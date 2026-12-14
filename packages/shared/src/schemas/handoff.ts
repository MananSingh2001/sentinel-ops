import { z } from "zod";

export const HANDOFF_SCHEMA_VERSION = "1.0.0" as const;

export const ParsedGitHubRepoSchema = z.object({
  owner: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  repo: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  ref: z.string().regex(/^[a-zA-Z0-9._\-/]+$/).optional(),
  canonicalUrl: z.string().url(),
});
export type ParsedGitHubRepo = z.infer<typeof ParsedGitHubRepoSchema>;

export class InvalidGitHubRepoUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidGitHubRepoUrlError";
  }
}

/**
 * Strictly validates public HTTPS GitHub repository URLs (blocking SSRF,
 * http://, localhost, private IPs, ports, credentials, and non-GitHub hosts).
 * Supports optional `@branch` suffix or `/tree/<branch>` path.
 */
export function parsePublicGitHubRepoUrl(rawInput: string): ParsedGitHubRepo {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new InvalidGitHubRepoUrlError("Repository URL is required.");
  }

  // Extract optional @ref suffix before URL parsing if present at the end
  let urlPart = trimmed;
  let explicitAtRef: string | undefined;
  const atMatch = /^(https:\/\/github\.com\/[^@#?\s]+)@([a-zA-Z0-9._\-/]+)$/.exec(
    trimmed,
  );
  if (atMatch) {
    urlPart = atMatch[1]!;
    explicitAtRef = atMatch[2];
  }

  let parsed: URL;
  try {
    parsed = new URL(urlPart);
  } catch {
    throw new InvalidGitHubRepoUrlError(
      "Invalid URL format. Expected https://github.com/<owner>/<repo>.",
    );
  }

  if (parsed.protocol !== "https:") {
    throw new InvalidGitHubRepoUrlError(
      "Only https:// public GitHub URLs are permitted.",
    );
  }

  if (parsed.hostname.toLowerCase() !== "github.com") {
    throw new InvalidGitHubRepoUrlError(
      `Host "${parsed.hostname}" is blocked; only public github.com repositories are allowed.`,
    );
  }

  if (parsed.port || parsed.username || parsed.password) {
    throw new InvalidGitHubRepoUrlError(
      "URL must not include credentials or custom ports.",
    );
  }

  if (parsed.search || parsed.hash) {
    throw new InvalidGitHubRepoUrlError(
      "URL must not include query strings or fragments.",
    );
  }

  const segments = parsed.pathname
    .replace(/\.git$/i, "")
    .split("/")
    .filter((s) => s.length > 0);

  if (segments.length < 2) {
    throw new InvalidGitHubRepoUrlError(
      "URL must include both owner and repository name (https://github.com/<owner>/<repo>).",
    );
  }

  const owner = segments[0]!;
  const repo = segments[1]!;

  if (
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !/^[a-zA-Z0-9._-]+$/.test(owner) ||
    !/^[a-zA-Z0-9._-]+$/.test(repo)
  ) {
    throw new InvalidGitHubRepoUrlError(
      "Invalid GitHub owner or repository name.",
    );
  }

  let ref = explicitAtRef;
  if (!ref && segments.length >= 4 && segments[2] === "tree") {
    ref = segments.slice(3).join("/");
  } else if (segments.length > 2 && !(segments.length >= 4 && segments[2] === "tree")) {
    throw new InvalidGitHubRepoUrlError(
      "URL path must point to https://github.com/<owner>/<repo> (or /tree/<ref>).",
    );
  }

  if (ref && (ref.includes("..") || !/^[a-zA-Z0-9._\-/]+$/.test(ref))) {
    throw new InvalidGitHubRepoUrlError("Invalid branch or tag ref.");
  }

  return ParsedGitHubRepoSchema.parse({
    owner,
    repo,
    ...(ref ? { ref } : {}),
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  });
}

export const RepoScanRequestSchema = z.object({
  repoUrl: z.string().min(1),
  focusNotes: z.string().max(12_000).optional(),
  maxFiles: z.number().int().min(1).max(50).default(30),
  maxTotalBytes: z.number().int().min(1024).max(500_000).default(250_000),
});
export type RepoScanRequest = z.infer<typeof RepoScanRequestSchema>;

export const ScanFindingSeveritySchema = z.enum(["high", "medium", "low"]);
export type ScanFindingSeverity = z.infer<typeof ScanFindingSeveritySchema>;

export const ScanFindingCategorySchema = z.enum([
  "security",
  "bug",
  "reliability",
  "config",
  "maintainability",
]);
export type ScanFindingCategory = z.infer<typeof ScanFindingCategorySchema>;

export const ScanFindingSchema = z.object({
  id: z.string().min(1),
  severity: ScanFindingSeveritySchema,
  category: ScanFindingCategorySchema,
  title: z.string().min(1),
  filePath: z.string().min(1),
  lineHint: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
  evidence: z.string().min(1),
  recommendedLocalAction: z.string().min(1),
});
export type ScanFinding = z.infer<typeof ScanFindingSchema>;

export const LocalSetupInstructionsSchema = z.object({
  requiredEnvVars: z.array(z.string().min(1)),
  suggestedModel: z.string().min(1),
  commands: z.array(z.string().min(1)),
});
export type LocalSetupInstructions = z.infer<
  typeof LocalSetupInstructionsSchema
>;

export const FixHandoffBundleSchema = z.object({
  schemaVersion: z.literal(HANDOFF_SCHEMA_VERSION),
  generatedAt: z.string().datetime(),
  sourceRepo: z.object({
    owner: z.string().min(1),
    repo: z.string().min(1),
    ref: z.string().min(1),
    commitSha: z.string().min(7).optional(),
    url: z.string().url(),
  }),
  scanLimits: z.object({
    filesScanned: z.number().int().nonnegative(),
    filesSkipped: z.number().int().nonnegative(),
    totalBytesScanned: z.number().int().nonnegative(),
    truncated: z.boolean(),
    reason: z.string().optional(),
  }),
  redactionSummary: z.object({
    secretsRedacted: z.number().int().nonnegative(),
    redactedCategories: z.array(z.string()).default([]),
    promptInjectionSignals: z.array(z.string()).default([]),
  }),
  findings: z.array(ScanFindingSchema),
  localSetup: LocalSetupInstructionsSchema,
});
export type FixHandoffBundle = z.infer<typeof FixHandoffBundleSchema>;
