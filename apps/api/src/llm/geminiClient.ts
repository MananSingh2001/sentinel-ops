import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import type { EscalationReason, ModelCallMetrics } from "@sentinel-ops/shared";
import { zodSchemaToCleanJsonSchema } from "./schemaUtils.js";

// Approximate Gemini Flash pricing (USD per 1M tokens) for observability cost attribution
const GEMINI_INPUT_USD_PER_M = 0.15;
const GEMINI_OUTPUT_USD_PER_M = 0.6;

export function estimateGeminiCostUsd(
  promptTokens: number,
  completionTokens: number,
): number {
  const cost =
    (promptTokens / 1_000_000) * GEMINI_INPUT_USD_PER_M +
    (completionTokens / 1_000_000) * GEMINI_OUTPUT_USD_PER_M;
  return Number(cost.toFixed(8));
}

export interface GeminiRawCallResponse {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

export type GeminiCaller = (params: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  jsonSchema: Record<string, unknown>;
  temperature: number;
  maxOutputTokens: number;
}) => Promise<GeminiRawCallResponse>;

export interface GeminiClientOptions {
  apiKey?: string | undefined;
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
  caller?: GeminiCaller;
}

export interface GeminiStructuredCallResult<T> {
  ok: boolean;
  data?: T;
  rawText: string;
  validationError?: string;
  metrics: ModelCallMetrics;
}

export class GeminiClient {
  private readonly model: string;
  private readonly temperature: number;
  private readonly maxOutputTokens: number;
  private readonly apiKey: string | undefined;
  private readonly caller: GeminiCaller | undefined;
  private sdkClient: GoogleGenAI | undefined;

  constructor(options: GeminiClientOptions = {}) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "gemini-2.5-flash";
    this.temperature = options.temperature ?? 0;
    this.maxOutputTokens = options.maxOutputTokens ?? 4096;
    this.caller = options.caller;
  }

  private getSdkClient(): GoogleGenAI {
    if (!this.apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not configured. Set it in .env to enable Gemini escalation.",
      );
    }
    if (!this.sdkClient) {
      this.sdkClient = new GoogleGenAI({ apiKey: this.apiKey });
    }
    return this.sdkClient;
  }

  async generateStructured<TSchema extends z.ZodTypeAny>(params: {
    systemPrompt: string;
    userPrompt: string;
    schema: TSchema;
    escalated?: boolean;
    escalationReason?: EscalationReason;
  }): Promise<GeminiStructuredCallResult<z.infer<TSchema>>> {
    const jsonSchema = zodSchemaToCleanJsonSchema(params.schema);
    const startMs = Date.now();

    try {
      let rawResponse: GeminiRawCallResponse;
      if (this.caller) {
        rawResponse = await this.caller({
          model: this.model,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          jsonSchema,
          temperature: this.temperature,
          maxOutputTokens: this.maxOutputTokens,
        });
      } else {
        const ai = this.getSdkClient();
        const response = await ai.models.generateContent({
          model: this.model,
          contents: params.userPrompt,
          config: {
            systemInstruction: params.systemPrompt,
            temperature: this.temperature,
            maxOutputTokens: this.maxOutputTokens,
            responseMimeType: "application/json",
            responseJsonSchema: jsonSchema,
          },
        });
        rawResponse = {
          text: response.text ?? "",
          promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
          completionTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
        };
      }

      const latencyMs = Math.max(1, Date.now() - startMs);
      const metrics: ModelCallMetrics = {
        provider: "gemini",
        model: this.model,
        prompt_tokens: rawResponse.promptTokens,
        completion_tokens: rawResponse.completionTokens,
        latency_ms: latencyMs,
        escalated: params.escalated ?? false,
        ...(params.escalationReason
          ? { escalation_reason: params.escalationReason }
          : {}),
        estimated_cost_usd: estimateGeminiCostUsd(
          rawResponse.promptTokens,
          rawResponse.completionTokens,
        ),
      };

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawResponse.text);
      } catch (err) {
        return {
          ok: false,
          rawText: rawResponse.text,
          validationError: `Invalid JSON from Gemini: ${err instanceof Error ? err.message : String(err)}`,
          metrics,
        };
      }

      const validated = params.schema.safeParse(parsedJson);
      if (!validated.success) {
        return {
          ok: false,
          rawText: rawResponse.text,
          validationError: validated.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
          metrics,
        };
      }

      return {
        ok: true,
        data: validated.data as z.infer<TSchema>,
        rawText: rawResponse.text,
        metrics,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startMs);
      return {
        ok: false,
        rawText: "",
        validationError: err instanceof Error ? err.message : String(err),
        metrics: {
          provider: "gemini",
          model: this.model,
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: latencyMs,
          escalated: params.escalated ?? false,
          ...(params.escalationReason
            ? { escalation_reason: params.escalationReason }
            : {}),
          estimated_cost_usd: 0,
        },
      };
    }
  }
}
