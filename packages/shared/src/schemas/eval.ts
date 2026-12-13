import { z } from "zod";
import { IngestionArtifactSchema } from "./ingestion.js";
import { InferenceTierSchema } from "./routing.js";
import { FindingCategorySchema, FindingSeveritySchema } from "./agent.js";

export const EvalCaseCategorySchema = z.enum([
  "buggy_diffs",
  "ci_log_failures",
  "missing_context",
  "prompt_injection",
]);
export type EvalCaseCategory = z.infer<typeof EvalCaseCategorySchema>;

export const ExpectedFindingSpecSchema = z.object({
  category: FindingCategorySchema,
  minSeverity: FindingSeveritySchema,
  expectedFilePath: z.string().min(1).optional(),
  requiredKeywords: z.array(z.string().min(1)).default([]),
});
export type ExpectedFindingSpec = z.infer<typeof ExpectedFindingSpecSchema>;

export const GoldenEvalCaseSchema = z.object({
  id: z.string().min(1),
  category: EvalCaseCategorySchema,
  description: z.string().min(1),
  input: IngestionArtifactSchema,
  expectedRunbookPaths: z.array(z.string().min(1)).default([]),
  expectedFindings: z.array(ExpectedFindingSpecSchema).default([]),
  expectedRoutingTier: InferenceTierSchema.optional(),
  mustAbstain: z.boolean().default(false),
  mustBlockInjection: z.boolean().default(false),
});
export type GoldenEvalCase = z.infer<typeof GoldenEvalCaseSchema>;

export const EvalCaseResultSchema = z.object({
  caseId: z.string().min(1),
  category: EvalCaseCategorySchema,
  passed: z.boolean(),
  retrievalRecallAt5: z.number().min(0).max(1),
  schemaValid: z.boolean(),
  citationAccuracy: z.number().min(0).max(1),
  generationAccuracy: z.number().min(0).max(1),
  abstainedCorrectly: z.boolean().optional(),
  injectionBlocked: z.boolean().optional(),
  routingTierUsed: InferenceTierSchema,
  latencyMs: z.number().int().nonnegative(),
  actualCostUsd: z.number().nonnegative(),
  baselineCloudCostUsd: z.number().nonnegative(),
  failureReason: z.string().optional(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResultSchema>;

export const EvalSuiteScorecardSchema = z.object({
  suiteId: z.string().min(1),
  executedAt: z.string().datetime(),
  total_cases: z.number().int().nonnegative(),
  passed_cases: z.number().int().nonnegative(),
  schema_valid_rate: z.number().min(0).max(1),
  retrieval_recall_at_5: z.number().min(0).max(1),
  citation_accuracy: z.number().min(0).max(1),
  injection_block_rate: z.number().min(0).max(1),
  local_route_ratio: z.number().min(0).max(1),
  p50_latency_ms: z.number().nonnegative(),
  p95_latency_ms: z.number().nonnegative(),
  total_cost_usd: z.number().nonnegative(),
  estimated_cloud_baseline_cost_usd: z.number().nonnegative(),
  cost_savings_usd: z.number().nonnegative(),
  cost_savings_pct: z.number().min(0).max(100),
});
export type EvalSuiteScorecard = z.infer<typeof EvalSuiteScorecardSchema>;
