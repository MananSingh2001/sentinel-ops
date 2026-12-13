import type { z } from "zod";
import type { ModelCallMetrics } from "@sentinel-ops/shared";
import { zodSchemaToCleanJsonSchema } from "./schemaUtils.js";

export interface OllamaClientOptions {
  baseUrl?: string;
  model?: string;
  embedModel?: string;
  numCtx?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface OllamaStructuredCallResult<T> {
  ok: boolean;
  data?: T;
  rawText: string;
  validationError?: string;
  metrics: ModelCallMetrics;
}

interface OllamaChatResponse {
  message?: {
    role?: string;
    content?: string;
  };
  prompt_eval_count?: number;
  eval_count?: number;
}

interface OllamaEmbeddingResponse {
  embedding?: number[];
}

export class OllamaClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly embedModel: string;
  private readonly numCtx: number;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OllamaClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "http://localhost:11434").replace(/\/$/, "");
    this.model = options.model ?? "llama3.2:3b";
    this.embedModel = options.embedModel ?? "nomic-embed-text";
    // Hardware guard: 4 GB VRAM requires num_ctx <= 4096
    this.numCtx = Math.min(options.numCtx ?? 4096, 4096);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 25_000;
  }

  async generateStructured<TSchema extends z.ZodTypeAny>(params: {
    systemPrompt: string;
    userPrompt: string;
    schema: TSchema;
  }): Promise<OllamaStructuredCallResult<z.infer<TSchema>>> {
    const jsonSchema = zodSchemaToCleanJsonSchema(params.schema);
    const startMs = Date.now();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: jsonSchema,
          options: {
            temperature: 0,
            num_ctx: this.numCtx,
          },
          messages: [
            {
              role: "system",
              content: `${params.systemPrompt}\nReturn ONLY valid JSON matching the provided JSON schema.`,
            },
            {
              role: "user",
              content: params.userPrompt,
            },
          ],
        }),
      });

      const latencyMs = Math.max(1, Date.now() - startMs);
      if (!response.ok) {
        const bodyText = await response.text();
        return {
          ok: false,
          rawText: bodyText,
          validationError: `Ollama HTTP ${response.status}: ${bodyText}`,
          metrics: {
            provider: "ollama",
            model: this.model,
            prompt_tokens: 0,
            completion_tokens: 0,
            latency_ms: latencyMs,
            escalated: false,
            estimated_cost_usd: 0,
          },
        };
      }

      const payload = (await response.json()) as OllamaChatResponse;
      const rawText = payload.message?.content ?? "";
      const promptTokens = payload.prompt_eval_count ?? 0;
      const completionTokens = payload.eval_count ?? 0;

      const metrics: ModelCallMetrics = {
        provider: "ollama",
        model: this.model,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        latency_ms: latencyMs,
        escalated: false,
        estimated_cost_usd: 0,
      };

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch (err) {
        return {
          ok: false,
          rawText,
          validationError: `Invalid JSON from Ollama: ${err instanceof Error ? err.message : String(err)}`,
          metrics,
        };
      }

      const validated = params.schema.safeParse(parsedJson);
      if (!validated.success) {
        return {
          ok: false,
          rawText,
          validationError: validated.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
          metrics,
        };
      }

      return {
        ok: true,
        data: validated.data as z.infer<TSchema>,
        rawText,
        metrics,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startMs);
      return {
        ok: false,
        rawText: "",
        validationError: err instanceof Error ? err.message : String(err),
        metrics: {
          provider: "ollama",
          model: this.model,
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: latencyMs,
          escalated: false,
          estimated_cost_usd: 0,
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async embed(text: string): Promise<number[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.embedModel,
          prompt: text,
        }),
      });
      if (!response.ok) {
        throw new Error(`Ollama embeddings HTTP ${response.status}`);
      }
      const data = (await response.json()) as OllamaEmbeddingResponse;
      if (!Array.isArray(data.embedding) || data.embedding.length === 0) {
        throw new Error("Ollama embeddings returned empty vector");
      }
      return data.embedding;
    } finally {
      clearTimeout(timer);
    }
  }
}
