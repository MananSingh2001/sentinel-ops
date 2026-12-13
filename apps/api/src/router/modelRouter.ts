import type { z } from "zod";
import {
  DEFAULT_ROUTING_POLICY,
  type EscalationReason,
  type LocalTaskType,
  type ModelCallMetrics,
  type RoutingDecision,
  type RoutingPolicy,
  type SubtaskKind,
} from "@sentinel-ops/shared";
import { GeminiClient } from "../llm/geminiClient.js";
import { OllamaClient } from "../llm/ollamaClient.js";

export interface RoutedTaskInput<TSchema extends z.ZodTypeAny> {
  taskType: SubtaskKind;
  systemPrompt: string;
  userPrompt: string;
  schema: TSchema;
  redactionVerified: boolean;
  estimatedPromptTokens?: number | undefined;
  diffLineCount?: number | undefined;
  complexityScore?: number | undefined;
}

export interface RoutedTaskResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  decision: RoutingDecision;
  callMetrics: ModelCallMetrics[];
}

const LOCAL_TASK_SET = new Set<string>([
  "secret_audit",
  "log_triage",
  "diff_classifier",
  "runbook_query_rewrite",
]);

function extractConfidence(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const record = data as Record<string, unknown>;
  if (typeof record.confidence === "number") {
    return record.confidence;
  }
  if (typeof record.overallConfidence === "number") {
    return record.overallConfidence;
  }
  return undefined;
}

export class ModelRouter {
  private readonly policy: RoutingPolicy;
  private readonly ollama: OllamaClient;
  private readonly gemini: GeminiClient;

  constructor(options: {
    policy?: RoutingPolicy;
    ollama: OllamaClient;
    gemini: GeminiClient;
  }) {
    this.policy = options.policy ?? DEFAULT_ROUTING_POLICY;
    this.ollama = options.ollama;
    this.gemini = options.gemini;
  }

  private isLocalTask(taskType: SubtaskKind): taskType is LocalTaskType {
    return LOCAL_TASK_SET.has(taskType);
  }

  async routeAndExecute<TSchema extends z.ZodTypeAny>(
    input: RoutedTaskInput<TSchema>,
  ): Promise<RoutedTaskResult<z.infer<TSchema>>> {
    const callMetrics: ModelCallMetrics[] = [];
    const complexityScore = input.complexityScore ?? 0.3;
    const estimatedTokens =
      input.estimatedPromptTokens ?? Math.ceil(input.userPrompt.length / 4);

    if (this.policy.requireRedactionBeforeCloud && !input.redactionVerified) {
      return {
        ok: false,
        error: "Redaction check must pass before model routing.",
        decision: {
          taskType: input.taskType,
          selectedTier: "ollama",
          model: this.policy.ollama.model,
          escalated: false,
          complexityScore,
          attemptCount: 1,
          redactionVerified: false,
        },
        callMetrics,
      };
    }

    // Cloud-only tasks go directly to Gemini
    if (!this.isLocalTask(input.taskType)) {
      const cloudRes = await this.gemini.generateStructured({
        systemPrompt: input.systemPrompt,
        userPrompt: input.userPrompt,
        schema: input.schema,
        escalated: false,
      });
      callMetrics.push(cloudRes.metrics);
      return {
        ok: cloudRes.ok,
        ...(cloudRes.data !== undefined ? { data: cloudRes.data } : {}),
        ...(cloudRes.validationError ? { error: cloudRes.validationError } : {}),
        decision: {
          taskType: input.taskType,
          selectedTier: "gemini",
          model: this.policy.gemini.model,
          escalated: false,
          complexityScore,
          attemptCount: 1,
          redactionVerified: input.redactionVerified,
        },
        callMetrics,
      };
    }

    // Check deterministic pre-call local budget thresholds
    let preflightEscalationReason: EscalationReason | undefined;
    if (estimatedTokens > this.policy.maxLocalPromptTokens) {
      preflightEscalationReason = "context_exceeds_local_budget";
    } else if (
      input.diffLineCount !== undefined &&
      input.diffLineCount > this.policy.maxLocalDiffLines
    ) {
      preflightEscalationReason = "high_diff_complexity";
    }

    if (preflightEscalationReason) {
      const cloudRes = await this.gemini.generateStructured({
        systemPrompt: input.systemPrompt,
        userPrompt: input.userPrompt,
        schema: input.schema,
        escalated: true,
        escalationReason: preflightEscalationReason,
      });
      callMetrics.push(cloudRes.metrics);
      return {
        ok: cloudRes.ok,
        ...(cloudRes.data !== undefined ? { data: cloudRes.data } : {}),
        ...(cloudRes.validationError ? { error: cloudRes.validationError } : {}),
        decision: {
          taskType: input.taskType,
          selectedTier: "gemini",
          model: this.policy.gemini.model,
          escalated: true,
          escalationReason: preflightEscalationReason,
          complexityScore,
          attemptCount: 1,
          redactionVerified: input.redactionVerified,
        },
        callMetrics,
      };
    }

    // Local Tier (Ollama llama3.2:3b) with max 2-attempt schema/invariant retry loop
    const maxAttempts = this.policy.maxLocalSchemaRetries;
    let lastValidationError: string | undefined;
    let lastConfidence: number | undefined;
    let attemptsRun = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsRun = attempt;
      const retryNote =
        attempt === 1
          ? ""
          : `\nPrevious JSON attempt failed validation (${lastValidationError ?? "unknown error"}). Fix all schema issues strictly.`;

      const localRes = await this.ollama.generateStructured({
        systemPrompt: `${input.systemPrompt}${retryNote}`,
        userPrompt: input.userPrompt,
        schema: input.schema,
      });

      if (!localRes.ok || localRes.data === undefined) {
        lastValidationError = localRes.validationError ?? "Schema validation failed";
        callMetrics.push(localRes.metrics);
        continue;
      }

      const confidence = extractConfidence(localRes.data);
      lastConfidence = confidence;

      if (
        confidence !== undefined &&
        confidence < this.policy.minLocalConfidence
      ) {
        callMetrics.push({
          ...localRes.metrics,
          escalated: true,
          escalation_reason: "low_local_confidence",
        });
        return this.escalateToGemini(
          input,
          "low_local_confidence",
          attemptsRun,
          complexityScore,
          confidence,
          callMetrics,
        );
      }

      callMetrics.push(localRes.metrics);
      return {
        ok: true,
        data: localRes.data,
        decision: {
          taskType: input.taskType,
          selectedTier: "ollama",
          model: this.policy.ollama.model,
          escalated: false,
          complexityScore,
          ...(confidence !== undefined ? { localConfidence: confidence } : {}),
          attemptCount: attemptsRun,
          redactionVerified: input.redactionVerified,
        },
        callMetrics,
      };
    }

    // Local validation exhausted after 2 attempts -> escalate to Cloud Tier
    const lastLocalMetric = callMetrics[callMetrics.length - 1];
    if (lastLocalMetric) {
      lastLocalMetric.escalated = true;
      lastLocalMetric.escalation_reason = "schema_validation_failed";
    }

    return this.escalateToGemini(
      input,
      "schema_validation_failed",
      attemptsRun,
      complexityScore,
      lastConfidence,
      callMetrics,
    );
  }

  private async escalateToGemini<TSchema extends z.ZodTypeAny>(
    input: RoutedTaskInput<TSchema>,
    reason: EscalationReason,
    localAttempts: number,
    complexityScore: number,
    localConfidence: number | undefined,
    callMetrics: ModelCallMetrics[],
  ): Promise<RoutedTaskResult<z.infer<TSchema>>> {
    const cloudRes = await this.gemini.generateStructured({
      systemPrompt: input.systemPrompt,
      userPrompt: input.userPrompt,
      schema: input.schema,
      escalated: true,
      escalationReason: reason,
    });
    callMetrics.push(cloudRes.metrics);

    return {
      ok: cloudRes.ok,
      ...(cloudRes.data !== undefined ? { data: cloudRes.data } : {}),
      ...(cloudRes.validationError ? { error: cloudRes.validationError } : {}),
      decision: {
        taskType: input.taskType,
        selectedTier: "gemini",
        model: this.policy.gemini.model,
        escalated: true,
        escalationReason: reason,
        complexityScore,
        ...(localConfidence !== undefined ? { localConfidence } : {}),
        attemptCount: localAttempts + 1,
        redactionVerified: input.redactionVerified,
      },
      callMetrics,
    };
  }
}
