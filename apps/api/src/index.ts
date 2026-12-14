import type { IncomingMessage, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { loadApiConfig } from "./config.js";
import { SentinelOrchestrator } from "./agent/orchestrator.js";
import { RunEventBus } from "./agent/runEventBus.js";
import {
  InMemoryRunStore,
  PostgresRunStore,
  type RunStore,
} from "./db/store.js";
import {
  createDemoGeminiCaller,
  createDemoOllamaFetch,
  seedDemoRunbooks,
} from "./demo/demoResponders.js";
import { GeminiClient } from "./llm/geminiClient.js";
import { OllamaClient } from "./llm/ollamaClient.js";
import {
  HybridEmbeddingProvider,
  HybridRunbookRetriever,
} from "./rag/hybridRetriever.js";
import { ModelRouter } from "./router/modelRouter.js";
import { buildApiServer } from "./server.js";

export * from "./config.js";
export * from "./pipeline/redactor.js";
export * from "./llm/schemaUtils.js";
export * from "./llm/ollamaClient.js";
export * from "./llm/geminiClient.js";
export * from "./router/modelRouter.js";
export * from "./rag/hybridRetriever.js";
export * from "./db/store.js";
export * from "./agent/citationVerifier.js";
export * from "./agent/orchestrator.js";
export * from "./server.js";
export * from "./agent/runEventBus.js";
export * from "./webhooks/githubWebhook.js";
export * from "./demo/demoResponders.js";
export * from "./demo/seedRunner.js";

let cachedAppPromise: Promise<FastifyInstance> | null = null;

export async function createConfiguredApiApp(): Promise<FastifyInstance> {
  const cfg = loadApiConfig();
  let pool: Pool | undefined;
  let store: RunStore;

  if (cfg.databaseUrl) {
    pool = new Pool({ connectionString: cfg.databaseUrl });
    const pgStore = new PostgresRunStore(pool);
    await pgStore.migrate();
    store = pgStore;
  } else {
    store = new InMemoryRunStore();
  }

  const demoMode =
    process.env.SENTINEL_DEMO_MODE === "true" ||
    (process.env.VERCEL === "1" && process.env.SENTINEL_DEMO_MODE !== "false");

  const ollama = new OllamaClient({
    baseUrl: cfg.ollamaBaseUrl,
    model: cfg.ollamaModel,
    embedModel: cfg.ollamaEmbedModel,
    numCtx: cfg.ollamaNumCtx,
    ...(demoMode ? { fetchImpl: createDemoOllamaFetch() } : {}),
  });
  const gemini = new GeminiClient({
    apiKey: cfg.geminiApiKey,
    model: cfg.geminiModel,
    ...(demoMode ? { caller: createDemoGeminiCaller() } : {}),
  });
  const router = new ModelRouter({ ollama, gemini });
  const retriever = new HybridRunbookRetriever({
    ...(pool ? { pool } : {}),
    embedder: new HybridEmbeddingProvider(ollama),
  });
  if (demoMode) {
    await seedDemoRunbooks(retriever);
  }
  const eventBus = new RunEventBus();
  const orchestrator = new SentinelOrchestrator({
    store,
    router,
    retriever,
    defaultRepoRoot: cfg.repoRoot,
    eventBus,
  });

  return buildApiServer({
    store,
    orchestrator,
    retriever,
    eventBus,
    ...(cfg.githubWebhookSecret
      ? { githubWebhookSecret: cfg.githubWebhookSecret }
      : {}),
    webUrl: cfg.webUrl,
  });
}

async function getApp(): Promise<FastifyInstance> {
  if (!cachedAppPromise) {
    cachedAppPromise = createConfiguredApiApp();
  }
  return cachedAppPromise;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const app = await getApp();
  await app.ready();
  app.server.emit("request", req, res);
}

async function start(): Promise<void> {
  const cfg = loadApiConfig();
  const app = await getApp();
  await app.listen({ port: cfg.port, host: "0.0.0.0" });
  console.log(`SentinelOps API listening on http://localhost:${cfg.port}`);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint && process.env.VERCEL !== "1") {
  start().catch((err: unknown) => {
    console.error("Failed to start SentinelOps API:", err);
    process.exitCode = 1;
  });
}
