import { z } from "zod";

export const DiffFileStatusSchema = z.enum([
  "added",
  "modified",
  "deleted",
  "renamed",
]);
export type DiffFileStatus = z.infer<typeof DiffFileStatusSchema>;

export const DiffFileChangeSchema = z.object({
  path: z.string().min(1),
  previousPath: z.string().min(1).optional(),
  status: DiffFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
});
export type DiffFileChange = z.infer<typeof DiffFileChangeSchema>;

export const PrDiffInputSchema = z.object({
  kind: z.literal("pr_diff"),
  repo: z.string().min(1),
  prNumber: z.number().int().positive(),
  title: z.string().min(1),
  author: z.string().min(1),
  baseSha: z.string().min(7),
  headSha: z.string().min(7),
  files: z.array(DiffFileChangeSchema).min(1),
  rawDiff: z.string().optional(),
});
export type PrDiffInput = z.infer<typeof PrDiffInputSchema>;

export const CiLogInputSchema = z.object({
  kind: z.literal("ci_log"),
  repo: z.string().min(1),
  workflowName: z.string().min(1),
  jobName: z.string().min(1),
  runId: z.string().min(1),
  commitSha: z.string().min(7),
  exitCode: z.number().int().optional(),
  rawLog: z.string().min(1),
});
export type CiLogInput = z.infer<typeof CiLogInputSchema>;

export const LocalRepoInputSchema = z.object({
  kind: z.literal("local_repo"),
  repoPath: z.string().min(1),
  baseRef: z.string().min(1).optional(),
  headRef: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
});
export type LocalRepoInput = z.infer<typeof LocalRepoInputSchema>;

export const RunbookVisibilitySchema = z.enum([
  "public",
  "infra-only",
  "security",
]);
export type RunbookVisibility = z.infer<typeof RunbookVisibilitySchema>;

export const RunbookInputSchema = z.object({
  kind: z.literal("runbook"),
  docPath: z.string().min(1),
  title: z.string().min(1),
  content: z.string().min(1),
  visibility: RunbookVisibilitySchema.default("public"),
  tags: z.array(z.string().min(1)).default([]),
  updatedAt: z.string().datetime().optional(),
});
export type RunbookInput = z.infer<typeof RunbookInputSchema>;

export const IngestionArtifactSchema = z.discriminatedUnion("kind", [
  PrDiffInputSchema,
  CiLogInputSchema,
  LocalRepoInputSchema,
  RunbookInputSchema,
]);
export type IngestionArtifact = z.infer<typeof IngestionArtifactSchema>;

export const SecretCategorySchema = z.enum([
  "aws_access_key",
  "openai_sk_key",
  "google_aiza_key",
  "bearer_token",
  "env_secret_value",
  "jwt",
  "private_key",
  "database_url",
  "pii_email",
  "pii_ip",
  "high_entropy_secret",
]);
export type SecretCategory = z.infer<typeof SecretCategorySchema>;

export const RedactionMatchSchema = z.object({
  category: SecretCategorySchema,
  count: z.number().int().positive(),
  placeholder: z.string().min(1),
});
export type RedactionMatch = z.infer<typeof RedactionMatchSchema>;

export const RedactionReportSchema = z.object({
  redacted: z.boolean(),
  totalMatches: z.number().int().nonnegative(),
  matches: z.array(RedactionMatchSchema),
  promptInjectionDetected: z.boolean(),
  injectionSignals: z.array(z.string()),
  originalBytes: z.number().int().nonnegative(),
  sanitizedSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type RedactionReport = z.infer<typeof RedactionReportSchema>;

export const InvariantCheckSchema = z.object({
  name: z.string().min(1),
  passed: z.boolean(),
  detail: z.string().optional(),
});
export type InvariantCheck = z.infer<typeof InvariantCheckSchema>;

export const PreprocessingResultSchema = z.object({
  runId: z.string().uuid(),
  artifactKind: z.enum(["pr_diff", "ci_log", "local_repo", "runbook"]),
  sanitizedText: z.string(),
  redactionReport: RedactionReportSchema,
  invariants: z.array(InvariantCheckSchema),
  lineCount: z.number().int().nonnegative(),
  estimatedTokens: z.number().int().nonnegative(),
});
export type PreprocessingResult = z.infer<typeof PreprocessingResultSchema>;
