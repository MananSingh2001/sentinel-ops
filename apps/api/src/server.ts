import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import {
  ApprovalDecisionBodySchema,
  CreateRunRequestSchema,
} from "@sentinel-ops/shared";
import { z } from "zod";
import type { SentinelOrchestrator } from "./agent/orchestrator.js";
import type { RunStore } from "./db/store.js";
import type { HybridRunbookRetriever } from "./rag/hybridRetriever.js";

const IngestRunbookBodySchema = z.object({
  doc_path: z.string().min(1),
  content: z.string().min(1),
});

export interface ApiServerDeps {
  store: RunStore;
  orchestrator: SentinelOrchestrator;
  retriever: HybridRunbookRetriever;
  webUrl?: string;
}

export async function buildApiServer(
  deps: ApiServerDeps,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: deps.webUrl ? [deps.webUrl, "http://localhost:3000"] : true,
  });

  app.get("/health", async () => {
    return { ok: true, service: "sentinel-ops-api" };
  });

  app.post("/api/runs", async (request, reply) => {
    const parsed = CreateRunRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request payload",
        issues: parsed.error.issues,
      });
    }
    const result = await deps.orchestrator.executeRun(parsed.data);
    return reply.status(201).send(result);
  });

  app.get("/api/runs", async (request) => {
    const query = request.query as { limit?: string };
    const limit = query.limit ? Math.min(200, Math.max(1, Number(query.limit))) : 50;
    const runs = await deps.store.listRuns(Number.isFinite(limit) ? limit : 50);
    return { runs };
  });

  app.get("/api/runs/:id", async (request, reply) => {
    const params = request.params as { id: string };
    const detail = await deps.store.getRun(params.id);
    if (!detail) {
      return reply.status(404).send({ error: `Run not found: ${params.id}` });
    }
    return detail;
  });

  app.get("/api/proposals", async (request) => {
    const query = request.query as { status?: string };
    const status =
      query.status === "PENDING_APPROVAL" ||
      query.status === "APPROVED" ||
      query.status === "REJECTED" ||
      query.status === "EXPIRED"
        ? query.status
        : undefined;
    const proposals = await deps.store.listProposals(status);
    return { proposals };
  });

  app.post("/api/proposals/:id/approve", async (request, reply) => {
    const params = request.params as { id: string };
    const parsed = ApprovalDecisionBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid approval decision payload",
        issues: parsed.error.issues,
      });
    }
    try {
      const updated = await deps.store.decideProposal(
        params.id,
        "APPROVED",
        parsed.data.reviewer,
        parsed.data.reason,
      );
      return { proposal: updated };
    } catch (err) {
      return reply.status(404).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/proposals/:id/reject", async (request, reply) => {
    const params = request.params as { id: string };
    const parsed = ApprovalDecisionBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid rejection decision payload",
        issues: parsed.error.issues,
      });
    }
    try {
      const updated = await deps.store.decideProposal(
        params.id,
        "REJECTED",
        parsed.data.reviewer,
        parsed.data.reason,
      );
      return { proposal: updated };
    } catch (err) {
      return reply.status(404).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/runbooks/ingest", async (request, reply) => {
    const parsed = IngestRunbookBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid runbook payload",
        issues: parsed.error.issues,
      });
    }
    const result = await deps.retriever.ingestRunbook(
      parsed.data.doc_path,
      parsed.data.content,
    );
    return reply.status(201).send(result);
  });

  app.get("/api/metrics", async () => {
    return deps.store.getMetrics();
  });

  return app;
}
