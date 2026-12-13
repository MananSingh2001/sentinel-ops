import { z } from "zod";
import { InferenceTierSchema, ModelCallMetricsSchema } from "./routing.js";

export const PipelineStageSchema = z.enum([
  "ingest",
  "redact",
  "retrieve",
  "route",
  "agent_step",
  "mcp_tool",
  "invariant_validation",
  "approval_gate",
  "complete",
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const TraceEventTypeSchema = z.enum([
  "stage_started",
  "stage_completed",
  "stage_failed",
  "secrets_redacted",
  "retrieval_completed",
  "routing_selected",
  "escalation_triggered",
  "schema_validated",
  "schema_failed",
  "citation_verified",
  "hallucinated_citation_caught",
  "tool_invoked",
  "approval_requested",
  "approval_decided",
]);
export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;

export const CostAttributionSchema = z.object({
  actualCostUsd: z.number().nonnegative(),
  baselineCloudCostUsd: z.number().nonnegative(),
  savingsUsd: z.number().nonnegative(),
});
export type CostAttribution = z.infer<typeof CostAttributionSchema>;

export const TraceEventSchema = z.object({
  eventId: z.string().uuid(),
  runId: z.string().uuid(),
  spanId: z.string().min(1),
  parentSpanId: z.string().min(1).optional(),
  stage: PipelineStageSchema,
  eventType: TraceEventTypeSchema,
  modelMetrics: ModelCallMetricsSchema.optional(),
  durationMs: z.number().int().nonnegative().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  timestamp: z.string().datetime(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const RunStatusSchema = z.enum([
  "running",
  "awaiting_approval",
  "completed",
  "failed",
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const TraceRunSummarySchema = z.object({
  runId: z.string().uuid(),
  artifactKind: z.enum(["pr_diff", "ci_log", "local_repo", "runbook"]),
  status: RunStatusSchema,
  primaryTier: InferenceTierSchema,
  escalated: z.boolean(),
  retrievedChunkIds: z.array(z.string().min(1)).default([]),
  totalLatencyMs: z.number().int().nonnegative().optional(),
  cost: CostAttributionSchema,
  findingsCount: z.number().int().nonnegative(),
  verifiedCitationsCount: z.number().int().nonnegative(),
  hallucinatedCitationsCaught: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().optional(),
});
export type TraceRunSummary = z.infer<typeof TraceRunSummarySchema>;
