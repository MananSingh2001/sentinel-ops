import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { DEFAULT_ROUTING_POLICY } from "@sentinel-ops/shared";

loadDotenv();

export interface ApiConfig {
  port: number;
  webUrl: string;
  databaseUrl: string | undefined;
  repoRoot: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaEmbedModel: string;
  ollamaNumCtx: number;
  geminiApiKey: string | undefined;
  geminiModel: string;
  githubWebhookSecret: string | undefined;
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const rawNumCtx = Number(env.OLLAMA_NUM_CTX ?? DEFAULT_ROUTING_POLICY.ollama.numCtx);
  // Enforce 4 GB VRAM constraint: never exceed 4096 context tokens on local Ollama
  const ollamaNumCtx = Number.isFinite(rawNumCtx) && rawNumCtx > 0
    ? Math.min(rawNumCtx, 4096)
    : 4096;

  return {
    port: Number(env.PORT ?? env.API_PORT ?? 4000),
    webUrl:
      env.WEB_URL?.trim() ||
      (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "http://localhost:3000"),
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    repoRoot: path.resolve(env.REPO_ROOT?.trim() || process.cwd()),
    ollamaBaseUrl: (env.OLLAMA_BASE_URL ?? DEFAULT_ROUTING_POLICY.ollama.baseUrl).replace(/\/$/, ""),
    ollamaModel: env.OLLAMA_MODEL ?? DEFAULT_ROUTING_POLICY.ollama.model,
    ollamaEmbedModel: env.OLLAMA_EMBED_MODEL ?? DEFAULT_ROUTING_POLICY.ollama.embedModel,
    ollamaNumCtx,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: env.GEMINI_MODEL ?? DEFAULT_ROUTING_POLICY.gemini.model,
    githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET?.trim() || undefined,
  };
}
