import { z } from "zod";

export const CodeCitationSchema = z
  .object({
    filePath: z.string().min(1),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    snippetHash: z.string().min(8).optional(),
    verified: z.boolean(),
    verificationNote: z.string().optional(),
  })
  .refine((data) => data.endLine >= data.startLine, {
    message: "endLine must be greater than or equal to startLine",
    path: ["endLine"],
  });
export type CodeCitation = z.infer<typeof CodeCitationSchema>;

export const RunbookCitationSchema = z.object({
  chunkId: z.string().min(1),
  docPath: z.string().min(1),
  sectionTitle: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  rrfScore: z.number().nonnegative(),
  vectorScore: z.number().min(0).max(1).optional(),
  keywordRank: z.number().int().positive().optional(),
});
export type RunbookCitation = z.infer<typeof RunbookCitationSchema>;

export const FindingSeveritySchema = z.enum([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

export const FindingCategorySchema = z.enum([
  "bug",
  "security",
  "performance",
  "ci_failure",
  "config",
  "reliability",
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const FindingSchema = z.object({
  id: z.string().min(1),
  severity: FindingSeveritySchema,
  category: FindingCategorySchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  rootCause: z.string().min(1),
  suggestedFix: z.string().min(1),
  codeCitations: z.array(CodeCitationSchema),
  runbookCitations: z.array(RunbookCitationSchema).default([]),
  confidence: z.number().min(0).max(1),
});
export type Finding = z.infer<typeof FindingSchema>;

export const RootCauseAnalysisOutputSchema = z.object({
  executiveSummary: z.string().min(1),
  abstainedDueToMissingContext: z.boolean().default(false),
  abstainReason: z.string().optional(),
  findings: z.array(FindingSchema),
  recommendedAction: z.enum([
    "approve_with_notes",
    "request_changes",
    "escalate_incident",
    "propose_patch",
    "abstain_missing_context",
  ]),
  overallConfidence: z.number().min(0).max(1),
});
export type RootCauseAnalysisOutput = z.infer<
  typeof RootCauseAnalysisOutputSchema
>;

export const AgentLoopBudgetSchema = z.object({
  max_steps: z.number().int().positive().max(6).default(6),
  timeout_ms: z.number().int().positive().max(45000).default(45000),
});
export type AgentLoopBudget = z.infer<typeof AgentLoopBudgetSchema>;

export const ReadOnlyMcpToolNameSchema = z.enum([
  "repo_search",
  "read_file_lines",
  "get_git_diff",
]);
export type ReadOnlyMcpToolName = z.infer<typeof ReadOnlyMcpToolNameSchema>;

export const GatedWriteMcpToolNameSchema = z.enum(["propose_patch"]);
export type GatedWriteMcpToolName = z.infer<typeof GatedWriteMcpToolNameSchema>;

export const McpToolNameSchema = z.union([
  ReadOnlyMcpToolNameSchema,
  GatedWriteMcpToolNameSchema,
]);
export type McpToolName = z.infer<typeof McpToolNameSchema>;

export const RepoSearchArgsSchema = z.object({
  query: z.string().min(1),
  path_filter: z.string().min(1).optional(),
});
export type RepoSearchArgs = z.infer<typeof RepoSearchArgsSchema>;

export const ReadFileLinesArgsSchema = z
  .object({
    file_path: z.string().min(1),
    start_line: z.number().int().positive(),
    end_line: z.number().int().positive(),
  })
  .refine((data) => data.end_line >= data.start_line, {
    message: "end_line must be greater than or equal to start_line",
    path: ["end_line"],
  });
export type ReadFileLinesArgs = z.infer<typeof ReadFileLinesArgsSchema>;

export const GetGitDiffArgsSchema = z.object({
  base_ref: z.string().min(1),
  head_ref: z.string().min(1),
});
export type GetGitDiffArgs = z.infer<typeof GetGitDiffArgsSchema>;

export const ProposePatchArgsSchema = z.object({
  file_path: z.string().min(1),
  unified_diff: z.string().min(1),
  rationale: z.string().min(1),
});
export type ProposePatchArgs = z.infer<typeof ProposePatchArgsSchema>;

export const McpToolCallRequestSchema = z.object({
  callId: z.string().min(1),
  toolName: McpToolNameSchema,
  args: z.record(z.string(), z.unknown()),
  stepNumber: z.number().int().positive().max(6),
});
export type McpToolCallRequest = z.infer<typeof McpToolCallRequestSchema>;

export const McpToolCallResultSchema = z.object({
  callId: z.string().min(1),
  toolName: McpToolNameSchema,
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  outputSummary: z.string(),
  error: z.string().optional(),
});
export type McpToolCallResult = z.infer<typeof McpToolCallResultSchema>;

export const ApprovalRiskLevelSchema = z.enum(["low", "medium", "high"]);
export type ApprovalRiskLevel = z.infer<typeof ApprovalRiskLevelSchema>;

export const ApprovalStatusSchema = z.enum([
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ApprovalGateRequestSchema = z.object({
  gateId: z.string().uuid(),
  runId: z.string().uuid(),
  toolName: GatedWriteMcpToolNameSchema,
  file_path: z.string().min(1),
  unified_diff: z.string().min(1),
  rationale: z.string().min(1),
  riskLevel: ApprovalRiskLevelSchema,
  status: ApprovalStatusSchema.default("PENDING_APPROVAL"),
  createdAt: z.string().datetime(),
});
export type ApprovalGateRequest = z.infer<typeof ApprovalGateRequestSchema>;

export const ApprovalGateDecisionSchema = z.object({
  gateId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  reviewer: z.string().min(1),
  reason: z.string().min(1),
  decidedAt: z.string().datetime(),
});
export type ApprovalGateDecision = z.infer<typeof ApprovalGateDecisionSchema>;

export const PatchProposalRecordSchema = z.object({
  proposal_id: z.string().uuid(),
  run_id: z.string().uuid().optional(),
  file_path: z.string().min(1),
  unified_diff: z.string().min(1),
  rationale: z.string().min(1),
  risk_level: ApprovalRiskLevelSchema.default("medium"),
  status: ApprovalStatusSchema.default("PENDING_APPROVAL"),
  created_at: z.string().datetime(),
  reviewer: z.string().min(1).optional(),
  decision_reason: z.string().min(1).optional(),
  decided_at: z.string().datetime().optional(),
});
export type PatchProposalRecord = z.infer<typeof PatchProposalRecordSchema>;

export const RepoSearchMatchSchema = z.object({
  file_path: z.string().min(1),
  line_number: z.number().int().positive(),
  line_text: z.string(),
});
export type RepoSearchMatch = z.infer<typeof RepoSearchMatchSchema>;

export const RepoSearchResultSchema = z.object({
  query: z.string().min(1),
  matches: z.array(RepoSearchMatchSchema),
  truncated: z.boolean(),
  scanned_files: z.number().int().nonnegative(),
});
export type RepoSearchResult = z.infer<typeof RepoSearchResultSchema>;

export const NumberedLineSchema = z.object({
  line_number: z.number().int().positive(),
  text: z.string(),
});
export type NumberedLine = z.infer<typeof NumberedLineSchema>;

export const ReadFileLinesResultSchema = z.object({
  file_path: z.string().min(1),
  start_line: z.number().int().positive(),
  end_line: z.number().int().positive(),
  total_file_lines: z.number().int().nonnegative(),
  lines: z.array(NumberedLineSchema),
});
export type ReadFileLinesResult = z.infer<typeof ReadFileLinesResultSchema>;

export const GetGitDiffResultSchema = z.object({
  base_ref: z.string().min(1),
  head_ref: z.string().min(1),
  files_changed: z.array(z.string()),
  diff: z.string(),
  truncated: z.boolean(),
});
export type GetGitDiffResult = z.infer<typeof GetGitDiffResultSchema>;
