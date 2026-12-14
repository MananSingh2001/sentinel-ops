import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import {
  AccessScopeSchema,
  ApprovalDecisionBodySchema,
  CreateRunRequestSchema,
} from "@sentinel-ops/shared";
import { z } from "zod";
import type { SentinelOrchestrator } from "./agent/orchestrator.js";
import { RunEventBus } from "./agent/runEventBus.js";
import type { RunStore } from "./db/store.js";
import type { HybridRunbookRetriever } from "./rag/hybridRetriever.js";
import {
  WebhookDeliveryDeduplicator,
  mapGitHubWebhookToRunRequest,
  verifyGitHubSignature,
} from "./webhooks/githubWebhook.js";

const IngestRunbookBodySchema = z.object({
  doc_path: z.string().min(1),
  content: z.string().min(1),
  access_scope: AccessScopeSchema.default("public"),
});

export interface ApiServerDeps {
  store: RunStore;
  orchestrator: SentinelOrchestrator;
  retriever: HybridRunbookRetriever;
  eventBus?: RunEventBus;
  githubWebhookSecret?: string;
  webUrl?: string;
}

export async function buildApiServer(
  deps: ApiServerDeps,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const eventBus = deps.eventBus ?? new RunEventBus();
  const webhookDeduplicator = new WebhookDeliveryDeduplicator();

  await app.register(cors, {
    origin:
      deps.webUrl && process.env.VERCEL !== "1"
        ? [deps.webUrl, "http://localhost:3000"]
        : true,
  });

  const healthHandler = async () => ({
    ok: true,
    service: "sentinel-ops-api",
  });
  app.get("/health", healthHandler);
  app.get("/api/health", healthHandler);

  app.post("/api/runs", async (request, reply) => {
    const query = request.query as { async?: string };
    const parsed = CreateRunRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request payload",
        issues: parsed.error.issues,
      });
    }

    if (query.async === "true") {
      const prepared = await deps.orchestrator.prepareRun(parsed.data);
      // Execute asynchronously so the UI can stream live steps over SSE
      void deps.orchestrator.executePreparedRun(prepared).catch(() => {
        // Error state & stage_failed trace step are persisted inside executePreparedRun
      });
      return reply.status(202).send({
        run: prepared.currentRun,
        steps: [],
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

  app.get("/api/runs/:id/stream", async (request, reply) => {
    const params = request.params as { id: string };
    const detail = await deps.store.getRun(params.id);
    if (!detail) {
      return reply.status(404).send({ error: `Run not found: ${params.id}` });
    }

    reply.hijack();
    const res = reply.raw;
    const origin = request.headers.origin;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...(origin ? { "Access-Control-Allow-Origin": origin } : { "Access-Control-Allow-Origin": "*" }),
    });

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const sentStepIds = new Set<string>();
    for (const step of detail.steps) {
      sentStepIds.add(step.step_id);
      writeEvent("trace_step", step);
    }

    if (detail.run.status !== "running") {
      writeEvent("done", detail.run);
      res.end();
      return;
    }

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": heartbeat\n\n");
      }
    }, 15_000);

    const unsubscribe = eventBus.subscribe(params.id, {
      onStep: (step) => {
        if (sentStepIds.has(step.step_id)) return;
        sentStepIds.add(step.step_id);
        writeEvent("trace_step", step);
      },
      onComplete: (run) => {
        writeEvent("done", run);
        cleanup();
        res.end();
      },
    });

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };

    request.raw.on("close", cleanup);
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
      parsed.data.access_scope,
    );
    return reply.status(201).send(result);
  });

  app.get("/api/metrics", async () => {
    return deps.store.getMetrics();
  });

  // Scoped webhook route preserving exact raw body bytes for HMAC-SHA256 verification
  await app.register(async (scoped) => {
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );

    scoped.post("/api/webhooks/github", async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(JSON.stringify(request.body ?? {}), "utf8");

      if (deps.githubWebhookSecret) {
        const sigHeader = request.headers["x-hub-signature-256"];
        const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
        if (!verifyGitHubSignature(rawBody, sig, deps.githubWebhookSecret)) {
          return reply.status(401).send({
            error: "Invalid X-Hub-Signature-256 HMAC signature",
          });
        }
      }

      const deliveryHeader = request.headers["x-github-delivery"];
      const deliveryId = Array.isArray(deliveryHeader)
        ? deliveryHeader[0]
        : deliveryHeader;
      if (deliveryId && webhookDeduplicator.has(deliveryId)) {
        return reply.status(200).send({
          deduplicated: true,
          delivery_id: deliveryId,
        });
      }

      let parsedPayload: unknown;
      try {
        parsedPayload = JSON.parse(rawBody.toString("utf8"));
      } catch {
        return reply.status(400).send({ error: "Invalid JSON webhook body" });
      }

      const eventHeader = request.headers["x-github-event"];
      const eventName = Array.isArray(eventHeader)
        ? eventHeader[0]
        : eventHeader;

      const mapped = mapGitHubWebhookToRunRequest(eventName, parsedPayload);
      if (mapped.kind === "ignored") {
        if (deliveryId) {
          webhookDeduplicator.record(deliveryId);
        }
        return reply.status(200).send({
          ignored: true,
          reason: mapped.reason,
        });
      }

      if (deliveryId) {
        webhookDeduplicator.record(deliveryId);
      }

      const prepared = await deps.orchestrator.prepareRun(mapped.request);
      void deps.orchestrator.executePreparedRun(prepared).catch(() => {
        // Failure persisted on prepared run
      });

      return reply.status(202).send({
        accepted: true,
        event: mapped.eventLabel,
        delivery_id: deliveryId ?? null,
        run_id: prepared.runId,
        status: prepared.currentRun.status,
      });
    });
  });

  return app;
}
