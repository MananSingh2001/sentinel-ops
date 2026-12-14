import { z } from "zod";
import {
  IngestionArtifactSchema,
  RedactionReportSchema,
  RunbookVisibilitySchema,
  type RunbookVisibility,
} from "./ingestion.js";
import {
  EscalationReasonSchema,
  InferenceTierSchema,
  SubtaskKindSchema,
} from "./routing.js";
import {
  PatchProposalRecordSchema,
  RootCauseAnalysisOutputSchema,
} from "./agent.js";
import {
  CostAttributionSchema,
  PipelineStageSchema,
  RunStatusSchema,
  TraceEventTypeSchema,
} from "./trace.js";

export const SecretAuditOutputSchema = z.object({
  riskLevel: z.enum(["none", "low", "medium", "high", "critical"]),
  suspiciousFindings: z.array(z.string().min(1)).max(20),
  promptInjectionSuspected: z.boolean(),
  confidence: z.number().min(0).max(1),
  summary: z.string().min(1),
});
export type SecretAuditOutput = z.infer<typeof SecretAuditOutputSchema>;

export const CallerRoleSchema = z.enum([
  "external_pr",
  "developer",
  "infra_oncall",
  "security_admin",
]);
export type CallerRole = z.infer<typeof CallerRoleSchema>;

export const ALLOWED_VISIBILITIES_BY_ROLE: Record<
  CallerRole,
  RunbookVisibility[]
> = {
  external_pr: ["public"],
  developer: ["public"],
  infra_oncall: ["public", "infra-only"],
  security_admin: ["public", "infra-only", "security"],
};

export function getAllowedVisibilitiesForRole(
  role: CallerRole = "developer",
): RunbookVisibility[] {
  return [...ALLOWED_VISIBILITIES_BY_ROLE[role]];
}

export const RetrievedChunkSchema = z.object({
  chunk_id: z.string().min(1),
  doc_path: z.string().min(1),
  section_title: z.string(),
  visibility: RunbookVisibilitySchema.default("public"),
  start_line: z.number().int().positive(),
  end_line: z.number().int().positive(),
  content: z.string(),
  vector_rank: z.number().int().positive().optional(),
  keyword_rank: z.number().int().positive().optional(),
  vector_score: z.number().min(0).max(1).optional(),
  keyword_score: z.number().nonnegative().optional(),
  rrf_score: z.number().nonnegative(),
});
export type RetrievedChunk = z.infer<typeof RetrievedChunkSchema>;

export const CreateRunRequestSchema = z.object({
  artifact: IngestionArtifactSchema,
  repoRoot: z.string().min(1).optional(),
  enableAgentTools: z.boolean().default(true),
  callerRole: CallerRoleSchema.optional(),
});
export type CreateRunRequest = z.infer<typeof CreateRunRequestSchema>;

export const TraceStepRecordSchema = z.object({
  step_id: z.string().uuid(),
  run_id: z.string().uuid(),
  span_id: z.string().min(1),
  stage: PipelineStageSchema,
  event_type: TraceEventTypeSchema,
  task_type: SubtaskKindSchema.optional(),
  provider: InferenceTierSchema.optional(),
  model: z.string().min(1).optional(),
  prompt_tokens: z.number().int().nonnegative().optional(),
  completion_tokens: z.number().int().nonnegative().optional(),
  latency_ms: z.number().int().nonnegative().optional(),
  escalated: z.boolean().default(false),
  escalation_reason: EscalationReasonSchema.optional(),
  estimated_cost_usd: z.number().nonnegative().default(0),
  payload: z.record(z.string(), z.unknown()).default({}),
  created_at: z.string().datetime(),
});
export type TraceStepRecord = z.infer<typeof TraceStepRecordSchema>;

export const RunRecordSchema = z.object({
  run_id: z.string().uuid(),
  artifact_kind: z.enum(["pr_diff", "ci_log", "local_repo", "runbook"]),
  status: RunStatusSchema,
  routing_tier: InferenceTierSchema,
  escalated: z.boolean(),
  escalation_reason: EscalationReasonSchema.optional(),
  redaction_report: RedactionReportSchema,
  retrieved_chunks: z.array(RetrievedChunkSchema).default([]),
  analysis_output: RootCauseAnalysisOutputSchema.optional(),
  proposals: z.array(PatchProposalRecordSchema).default([]),
  hallucinated_citations_caught: z.number().int().nonnegative().default(0),
  total_latency_ms: z.number().int().nonnegative().optional(),
  cost: CostAttributionSchema,
  error: z.string().optional(),
  created_at: z.string().datetime(),
  completed_at: z.string().datetime().optional(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export const RunDetailResponseSchema = z.object({
  run: RunRecordSchema,
  steps: z.array(TraceStepRecordSchema),
});
export type RunDetailResponse = z.infer<typeof RunDetailResponseSchema>;

export const ApprovalDecisionBodySchema = z.object({
  reviewer: z.string().min(1).default("human-reviewer"),
  reason: z.string().min(1),
});
export type ApprovalDecisionBody = z.infer<typeof ApprovalDecisionBodySchema>;

export const MetricsSummarySchema = z.object({
  total_runs: z.number().int().nonnegative(),
  local_runs: z.number().int().nonnegative(),
  cloud_runs: z.number().int().nonnegative(),
  local_route_ratio: z.number().min(0).max(1),
  total_cost_usd: z.number().nonnegative(),
  estimated_cloud_baseline_cost_usd: z.number().nonnegative(),
  cost_savings_usd: z.number().nonnegative(),
  p50_latency_ms: z.number().nonnegative(),
  p95_latency_ms: z.number().nonnegative(),
  pending_proposals: z.number().int().nonnegative(),
  hallucinated_citations_caught: z.number().int().nonnegative(),
});
export type MetricsSummary = z.infer<typeof MetricsSummarySchema>;
