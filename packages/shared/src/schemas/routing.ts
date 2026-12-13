import { z } from "zod";

export const InferenceTierSchema = z.enum(["ollama", "gemini"]);
export type InferenceTier = z.infer<typeof InferenceTierSchema>;

export const LocalTaskTypeSchema = z.enum([
  "secret_audit",
  "log_triage",
  "diff_classifier",
  "runbook_query_rewrite",
]);
export type LocalTaskType = z.infer<typeof LocalTaskTypeSchema>;

export const CloudTaskTypeSchema = z.enum([
  "multi_file_root_cause",
  "architectural_review",
  "escalated_fallback",
]);
export type CloudTaskType = z.infer<typeof CloudTaskTypeSchema>;

export const SubtaskKindSchema = z.union([
  LocalTaskTypeSchema,
  CloudTaskTypeSchema,
]);
export type SubtaskKind = z.infer<typeof SubtaskKindSchema>;

/**
 * Hardware constraint: target GPU has 4 GB VRAM.
 * Keep numCtx <= 4096 and temperature === 0 for deterministic JSON extraction
 * without CPU spillover. Never load multiple local LLMs concurrently.
 */
export const OllamaRuntimeConfigSchema = z.object({
  baseUrl: z.string().url().default("http://localhost:11434"),
  model: z.string().min(1).default("llama3.2:3b"),
  embedModel: z.string().min(1).default("nomic-embed-text"),
  numCtx: z.number().int().positive().max(4096).default(4096),
  temperature: z.literal(0).default(0),
  keepAlive: z.string().min(1).default("5m"),
});
export type OllamaRuntimeConfig = z.infer<typeof OllamaRuntimeConfigSchema>;

export const GeminiRuntimeConfigSchema = z.object({
  model: z.string().min(1).default("gemini-2.5-flash"),
  temperature: z.number().min(0).max(1).default(0),
  maxOutputTokens: z.number().int().positive().max(8192).default(4096),
});
export type GeminiRuntimeConfig = z.infer<typeof GeminiRuntimeConfigSchema>;

export const EscalationReasonSchema = z.enum([
  "low_local_confidence",
  "schema_validation_failed",
  "invariant_check_failed",
  "context_exceeds_local_budget",
  "high_diff_complexity",
  "security_sensitive_path",
  "ambiguous_stack_trace",
  "cloud_only_task_type",
]);
export type EscalationReason = z.infer<typeof EscalationReasonSchema>;

export const RoutingPolicySchema = z.object({
  localTaskTypes: z.array(LocalTaskTypeSchema),
  cloudTaskTypes: z.array(CloudTaskTypeSchema),
  minLocalConfidence: z.number().min(0).max(1),
  maxLocalSchemaRetries: z.number().int().min(1).max(2),
  maxLocalDiffLines: z.number().int().positive(),
  maxLocalPromptTokens: z.number().int().positive().max(3600),
  requireRedactionBeforeCloud: z.boolean(),
  securitySensitivePathPatterns: z.array(z.string().min(1)),
  ollama: OllamaRuntimeConfigSchema,
  gemini: GeminiRuntimeConfigSchema,
});
export type RoutingPolicy = z.infer<typeof RoutingPolicySchema>;

export const DEFAULT_ROUTING_POLICY: RoutingPolicy = RoutingPolicySchema.parse({
  localTaskTypes: [
    "secret_audit",
    "log_triage",
    "diff_classifier",
    "runbook_query_rewrite",
  ],
  cloudTaskTypes: [
    "multi_file_root_cause",
    "architectural_review",
    "escalated_fallback",
  ],
  minLocalConfidence: 0.75,
  maxLocalSchemaRetries: 2,
  maxLocalDiffLines: 350,
  maxLocalPromptTokens: 3200,
  requireRedactionBeforeCloud: true,
  securitySensitivePathPatterns: [
    "**/auth/**",
    "**/security/**",
    "**/crypto/**",
    "**/infra/**",
    "**/.github/workflows/**",
  ],
  ollama: {
    baseUrl: "http://localhost:11434",
    model: "llama3.2:3b",
    embedModel: "nomic-embed-text",
    numCtx: 4096,
    temperature: 0,
    keepAlive: "5m",
  },
  gemini: {
    model: "gemini-2.5-flash",
    temperature: 0,
    maxOutputTokens: 4096,
  },
});

export const ModelCallMetricsSchema = z.object({
  provider: InferenceTierSchema,
  model: z.string().min(1),
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  latency_ms: z.number().int().nonnegative(),
  escalated: z.boolean(),
  escalation_reason: EscalationReasonSchema.optional(),
  estimated_cost_usd: z.number().nonnegative(),
});
export type ModelCallMetrics = z.infer<typeof ModelCallMetricsSchema>;

export const RoutingDecisionSchema = z.object({
  taskType: SubtaskKindSchema,
  selectedTier: InferenceTierSchema,
  model: z.string().min(1),
  escalated: z.boolean(),
  escalationReason: EscalationReasonSchema.optional(),
  complexityScore: z.number().min(0).max(1),
  localConfidence: z.number().min(0).max(1).optional(),
  attemptCount: z.number().int().positive(),
  redactionVerified: z.boolean(),
});
export type RoutingDecision = z.infer<typeof RoutingDecisionSchema>;

/**
 * Structured output schema enforced on Ollama (`format` JSON schema)
 * for Stage 1 deterministic diff classification.
 */
export const DiffClassifierOutputSchema = z.object({
  primaryDomain: z.enum([
    "backend",
    "frontend",
    "database",
    "ci_cd",
    "security",
    "infrastructure",
    "other",
  ]),
  complexity: z.enum(["low", "medium", "high"]),
  requiresCloudEscalation: z.boolean(),
  suspectedIssueType: z.string().min(1),
  confidence: z.number().min(0).max(1),
  keywords: z.array(z.string().min(1)).max(12),
});
export type DiffClassifierOutput = z.infer<typeof DiffClassifierOutputSchema>;

/**
 * Structured output schema for local Ollama CI log triage.
 */
export const LogTriageOutputSchema = z.object({
  errorSignatures: z.array(z.string().min(1)).max(10),
  relevantLineNumbers: z.array(z.number().int().positive()).max(50),
  suspectedFiles: z.array(z.string().min(1)).max(20),
  summary: z.string().min(1),
  confidence: z.number().min(0).max(1),
});
export type LogTriageOutput = z.infer<typeof LogTriageOutputSchema>;

/**
 * Structured output schema for local Ollama runbook query rewrite.
 */
export const RunbookQueryRewriteOutputSchema = z.object({
  semanticQuery: z.string().min(1),
  keywordTerms: z.array(z.string().min(1)).min(1).max(10),
  confidence: z.number().min(0).max(1),
});
export type RunbookQueryRewriteOutput = z.infer<
  typeof RunbookQueryRewriteOutputSchema
>;
