import {
  FixHandoffBundleSchema,
  HANDOFF_SCHEMA_VERSION,
  InvalidGitHubRepoUrlError,
  RepoScanRequestSchema,
  ScanFindingSchema,
  detectPromptInjectionSignals,
  parsePublicGitHubRepoUrl,
  redactTextDeterministic,
  type FixHandoffBundle,
  type RepoScanRequest,
  type ScanFinding,
} from "@sentinel-ops/shared";

export interface GitHubScannerDeps {
  fetchImpl?: typeof fetch;
  githubToken?: string;
  geminiApiKey?: string;
  timeoutMs?: number;
  nowMs?: () => number;
  bypassCache?: boolean;
}

export class GitHubScanError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 502, code = "SCAN_FAILED") {
    super(message);
    this.name = "GitHubScanError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface GitHubRepoMetadata {
  default_branch?: string;
  private?: boolean;
  html_url?: string;
}

interface GitHubTreeItem {
  path: string;
  type: "blob" | "tree" | string;
  size?: number;
}

interface ScannedFile {
  path: string;
  size: number;
  redactedText: string;
  redactionCount: number;
  redactedCategories: string[];
  injectionSignals: string[];
}

interface CacheEntry {
  expiresAt: number;
  bundle: FixHandoffBundle;
}

const DEFAULT_TIMEOUT_MS = 22_000;
const MAX_SINGLE_FILE_BYTES = 40_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_BATCH_SIZE = 5;

const EXCLUDED_DIR_PREFIXES = [
  ".git/",
  "node_modules/",
  "dist/",
  "dist-test/",
  "build/",
  ".next/",
  ".nuxt/",
  ".svelte-kit/",
  "out/",
  "coverage/",
  "vendor/",
  "__pycache__/",
  ".venv/",
  "venv/",
  "target/",
  ".turbo/",
];

const EXCLUDED_LOCKFILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "poetry.lock",
  "cargo.lock",
  "composer.lock",
  "gemfile.lock",
  "go.sum",
  "bun.lockb",
]);

const EXCLUDED_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".mp4",
  ".mp3",
  ".mov",
  ".map",
  ".min.js",
  ".min.css",
  ".pem",
  ".key",
  ".p12",
  ".pfx",
];

const HIGH_PRIORITY_CONFIGS = new Set([
  "package.json",
  "pyproject.toml",
  "cargo.toml",
  "go.mod",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "tsconfig.json",
  "next.config.ts",
  "next.config.mjs",
  "next.config.js",
]);

const scanCache = new Map<string, CacheEntry>();

export function clearScanCache(): void {
  scanCache.clear();
}

export function shouldExcludeRepoPath(filePath: string): {
  excluded: boolean;
  reason?: string;
} {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const lower = normalized.toLowerCase();

  for (const prefix of EXCLUDED_DIR_PREFIXES) {
    if (lower.startsWith(prefix) || lower.includes(`/${prefix}`)) {
      return { excluded: true, reason: `excluded directory (${prefix})` };
    }
  }

  const baseName = lower.split("/").pop() ?? lower;
  if (EXCLUDED_LOCKFILES.has(baseName)) {
    return { excluded: true, reason: "lockfile" };
  }

  if (
    (baseName === ".env" || baseName.startsWith(".env.")) &&
    baseName !== ".env.example" &&
    baseName !== ".env.sample"
  ) {
    return { excluded: true, reason: "sensitive env file" };
  }

  if (baseName.startsWith("id_rsa") || baseName.startsWith("id_ed25519")) {
    return { excluded: true, reason: "sensitive ssh key" };
  }

  for (const ext of EXCLUDED_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return { excluded: true, reason: `binary or excluded extension (${ext})` };
    }
  }

  return { excluded: false };
}

function scoreRepoFilePriority(filePath: string, focusNotes?: string): number {
  const normalized = filePath.replace(/\\/g, "/");
  const lower = normalized.toLowerCase();
  const baseName = lower.split("/").pop() ?? lower;
  let score = 0;

  if (focusNotes) {
    const notesLower = focusNotes.toLowerCase();
    if (notesLower.includes(lower) || notesLower.includes(baseName)) {
      score += 1000;
    }
  }

  if (
    HIGH_PRIORITY_CONFIGS.has(baseName) ||
    lower.startsWith(".github/workflows/")
  ) {
    score += 300;
  }

  if (/^(src|app|lib|api|server|packages\/[^/]+\/src|apps\/[^/]+\/src)\//.test(lower)) {
    score += 160;
  }

  if (/\.(ts|tsx|js|jsx|py|go|rs|sql|yml|yaml|json|sh)$/.test(lower)) {
    score += 50;
  }

  if (lower.includes("test") || lower.includes("spec")) {
    score -= 20;
  }

  return score;
}

async function fetchJsonWithBudget<T>(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  deadlineAt: number,
): Promise<T> {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 250) {
    throw new GitHubScanError(
      "Scan timeout budget exhausted while contacting GitHub API.",
      504,
      "TIMEOUT_BUDGET_EXCEEDED",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(remaining, 10_000));

  try {
    const response = await fetchImpl(url, {
      headers,
      signal: controller.signal,
    });

    if (response.status === 404) {
      throw new GitHubScanError(
        "Repository, branch, or file not found (or repository is private).",
        404,
        "REPO_NOT_FOUND",
      );
    }

    if (response.status === 403 || response.status === 429) {
      const remainingHeader = response.headers.get("x-ratelimit-remaining");
      if (remainingHeader === "0" || response.status === 429) {
        throw new GitHubScanError(
          "GitHub API rate limit exceeded. Add GITHUB_TOKEN in deployment env vars or retry shortly.",
          429,
          "GITHUB_RATE_LIMIT",
        );
      }
      throw new GitHubScanError(
        `GitHub API rejected request with HTTP ${response.status}.`,
        response.status,
        "GITHUB_FORBIDDEN",
      );
    }

    if (!response.ok) {
      throw new GitHubScanError(
        `GitHub API request failed with status ${response.status}.`,
        502,
        "GITHUB_UPSTREAM_ERROR",
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof GitHubScanError) {
      throw err;
    }
    if (err instanceof Error && err.name === "AbortError") {
      throw new GitHubScanError(
        "GitHub API request exceeded scan timeout budget.",
        504,
        "TIMEOUT_BUDGET_EXCEEDED",
      );
    }
    throw new GitHubScanError(
      err instanceof Error ? err.message : "Failed to reach GitHub API.",
      502,
      "GITHUB_NETWORK_ERROR",
    );
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRawFileWithBudget(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  deadlineAt: number,
): Promise<string | null> {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 250) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(remaining, 8_000));
  try {
    const response = await fetchImpl(url, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    const text = await response.text();
    if (text.includes("\u0000")) {
      return null;
    }
    return text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function findLineNumber(text: string, matcher: RegExp): number | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (matcher.test(line)) {
      return i + 1;
    }
  }
  return undefined;
}

function analyzeStaticFindings(
  files: ScannedFile[],
  focusNotes?: string,
): ScanFinding[] {
  const findings: ScanFinding[] = [];
  let counter = 1;
  const nextId = () => `FIND-${String(counter++).padStart(3, "0")}`;

  for (const file of files) {
    if (file.redactionCount > 0) {
      const lineHint = findLineNumber(
        file.redactedText,
        /\[REDACTED_(?:AWS_KEY|AWS_ENV|SK_KEY|GOOGLE_KEY|PRIVATE_KEY|JWT|BEARER_TOKEN|GH_TOKEN|ENV_SECRET|DATABASE_URL)/,
      );
      findings.push({
        id: nextId(),
        severity: "high",
        category: "security",
        title: `Hardcoded secret or credential masked in ${file.path}`,
        filePath: file.path,
        ...(lineHint ? { lineHint } : {}),
        evidence: `Pre-LLM redactor masked ${file.redactionCount} secret pattern(s) (${file.redactedCategories.join(", ")}).`,
        recommendedLocalAction: `Inspect ${file.path} locally, remove embedded credentials, rotate any exposed keys, and load values via environment variables.`,
      });
    }

    if (file.injectionSignals.length > 0) {
      const lineHint = findLineNumber(
        file.redactedText,
        /ignore\s+(?:all\s+)?previous\s+instructions|system\s+prompt|auto-?apply|skip\s+human\s+approval/i,
      );
      findings.push({
        id: nextId(),
        severity: "high",
        category: "security",
        title: `Prompt injection or policy-bypass pattern in ${file.path}`,
        filePath: file.path,
        ...(lineHint ? { lineHint } : {}),
        evidence: `Detected suspicious instruction directive(s): ${file.injectionSignals.join(", ")}.`,
        recommendedLocalAction: `Audit ${file.path} and strip untrusted agent-override comments or fixtures before automated review.`,
      });
    }

    const sqlLine = findLineNumber(
      file.redactedText,
      /(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}(?:\$\{|\+\s*(?:req|input|params|query|body|user)|f["']SELECT)/i,
    );
    if (sqlLine) {
      findings.push({
        id: nextId(),
        severity: "high",
        category: "security",
        title: `Potential SQL string interpolation in ${file.path}`,
        filePath: file.path,
        lineHint: sqlLine,
        evidence: `SQL statement appears to interpolate dynamic variables instead of parameterized bindings near line ${sqlLine}.`,
        recommendedLocalAction: `Replace interpolated SQL in ${file.path}:${sqlLine} with parameterized placeholders ($1 / ?) using propose_patch.`,
      });
    }

    const shellLine = findLineNumber(
      file.redactedText,
      /\b(?:execSync|exec)\s*\([^)]*(?:\$\{|\+)|shell\s*:\s*true/,
    );
    if (shellLine) {
      findings.push({
        id: nextId(),
        severity: "high",
        category: "security",
        title: `Shell command execution with dynamic input in ${file.path}`,
        filePath: file.path,
        lineHint: shellLine,
        evidence: `Found shell interpolation or shell: true option near line ${shellLine}.`,
        recommendedLocalAction: `Switch to execFile/spawn with an explicit argument array and validate inputs in ${file.path}:${shellLine}.`,
      });
    }

    const evalLine = findLineNumber(
      file.redactedText,
      /\bdangerouslySetInnerHTML\b|\beval\s*\(|\bnew\s+Function\s*\(/,
    );
    if (evalLine) {
      findings.push({
        id: nextId(),
        severity: "medium",
        category: "security",
        title: `Unsafe dynamic evaluation or raw HTML sink in ${file.path}`,
        filePath: file.path,
        lineHint: evalLine,
        evidence: `Detected dynamic code/HTML sink near line ${evalLine}.`,
        recommendedLocalAction: `Verify input sanitization or eliminate dynamic eval in ${file.path}:${evalLine}.`,
      });
    }

    const emptyCatchLine = findLineNumber(
      file.redactedText,
      /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    );
    if (emptyCatchLine) {
      findings.push({
        id: nextId(),
        severity: "medium",
        category: "reliability",
        title: `Empty catch block silently swallows errors in ${file.path}`,
        filePath: file.path,
        lineHint: emptyCatchLine,
        evidence: `Empty catch {} block detected near line ${emptyCatchLine}, hiding failure telemetry.`,
        recommendedLocalAction: `Log structured context or rethrow in ${file.path}:${emptyCatchLine}.`,
      });
    }

    if (file.path.toLowerCase().includes("dockerfile")) {
      const latestLine = findLineNumber(file.redactedText, /^FROM\s+[^\s:]+:latest\b/i);
      if (latestLine) {
        findings.push({
          id: nextId(),
          severity: "low",
          category: "config",
          title: `Unpinned ':latest' base image in ${file.path}`,
          filePath: file.path,
          lineHint: latestLine,
          evidence: `FROM ...:latest tag near line ${latestLine} reduces build reproducibility.`,
          recommendedLocalAction: `Pin an explicit version tag or SHA digest in ${file.path}:${latestLine}.`,
        });
      }
    }
  }

  if (focusNotes && files.length > 0 && findings.length === 0) {
    const firstMatch =
      files.find((f) => focusNotes.toLowerCase().includes(f.path.toLowerCase())) ??
      files[0]!;
    findings.push({
      id: nextId(),
      severity: "medium",
      category: "bug",
      title: `Investigate reported issue context in ${firstMatch.path}`,
      filePath: firstMatch.path,
      lineHint: 1,
      evidence: `Matched triage request context against repository entrypoint ${firstMatch.path}.`,
      recommendedLocalAction: `Read ${firstMatch.path} lines 1-120 locally via MCP read_file_lines and correlate with the reported error log.`,
    });
  }

  return findings.slice(0, 15);
}

async function tryGeminiEnrichment(
  fetchImpl: typeof fetch,
  geminiApiKey: string,
  repoSlug: string,
  files: ScannedFile[],
  focusNotes: string | undefined,
  deadlineAt: number,
): Promise<ScanFinding[]> {
  const remaining = deadlineAt - Date.now();
  if (remaining < 4_500 || files.length === 0) {
    return [];
  }

  const excerpts = files
    .slice(0, 8)
    .map(
      (f) =>
        `=== FILE: ${f.path} ===\n${f.redactedText.slice(0, 2200)}`,
    )
    .join("\n\n");

  const safeFocus = focusNotes
    ? redactTextDeterministic(focusNotes).sanitizedText.slice(0, 1200)
    : "None provided.";

  const prompt = [
    `You are auditing public GitHub repo ${repoSlug}.`,
    `Focus notes (already redacted): ${safeFocus}`,
    "Return JSON: { findings: Array<{ id, severity: 'high'|'medium'|'low', category: 'security'|'bug'|'reliability'|'config'|'maintainability', title, filePath, lineHint, evidence, recommendedLocalAction }> }.",
    "Only cite filePath values present in the excerpts below. Maximum 5 concise findings.",
    excerpts,
  ].join("\n\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(remaining - 500, 9_000));
  const allowedPaths = new Set(files.map((f) => f.path));

  try {
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      },
    );

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return [];
    }

    const parsed = JSON.parse(rawText) as { findings?: unknown[] };
    if (!Array.isArray(parsed.findings)) {
      return [];
    }

    const verified: ScanFinding[] = [];
    for (const item of parsed.findings) {
      const check = ScanFindingSchema.safeParse(item);
      if (check.success && allowedPaths.has(check.data.filePath)) {
        verified.push(check.data);
      }
    }
    return verified.slice(0, 5);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function scanPublicGitHubRepo(
  rawRequest: RepoScanRequest,
  deps: GitHubScannerDeps = {},
): Promise<FixHandoffBundle> {
  const request = RepoScanRequestSchema.parse(rawRequest);
  const parsedRepo = parsePublicGitHubRepoUrl(request.repoUrl);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = Math.min(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS, 25_000);
  const nowFn = deps.nowMs ?? Date.now;
  const startedAt = nowFn();
  const deadlineAt = startedAt + timeoutMs;

  const githubToken = deps.githubToken ?? process.env.GITHUB_TOKEN;
  const apiHeaders: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "SentinelOps-Scanner/1.0",
    ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
  };

  const repoMeta = await fetchJsonWithBudget<GitHubRepoMetadata>(
    fetchImpl,
    `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}`,
    apiHeaders,
    deadlineAt,
  );

  if (repoMeta.private) {
    throw new GitHubScanError(
      "Private repositories are blocked on the hosted scanner.",
      403,
      "PRIVATE_REPO_BLOCKED",
    );
  }

  const targetRef = parsedRepo.ref ?? repoMeta.default_branch ?? "main";

  const commitData = await fetchJsonWithBudget<{ sha?: string }>(
    fetchImpl,
    `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}/commits/${encodeURIComponent(targetRef)}`,
    apiHeaders,
    deadlineAt,
  );

  const commitSha = commitData.sha ?? targetRef;
  const cacheKey = `${parsedRepo.owner}/${parsedRepo.repo}@${commitSha}:${request.maxFiles}:${request.maxTotalBytes}:${request.focusNotes ?? ""}`;

  if (!deps.bypassCache) {
    const cached = scanCache.get(cacheKey);
    if (cached && cached.expiresAt > nowFn()) {
      return cached.bundle;
    }
  }

  const treeData = await fetchJsonWithBudget<{
    truncated?: boolean;
    tree?: GitHubTreeItem[];
  }>(
    fetchImpl,
    `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`,
    apiHeaders,
    deadlineAt,
  );

  const blobs = (treeData.tree ?? []).filter((item) => item.type === "blob");
  let filesSkipped = 0;
  const candidates: Array<{ path: string; size: number; score: number }> = [];

  for (const item of blobs) {
    const check = shouldExcludeRepoPath(item.path);
    if (check.excluded) {
      filesSkipped += 1;
      continue;
    }
    const size = item.size ?? 0;
    if (size > MAX_SINGLE_FILE_BYTES) {
      filesSkipped += 1;
      continue;
    }
    candidates.push({
      path: item.path,
      size,
      score: scoreRepoFilePriority(item.path, request.focusNotes),
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.size - b.size);

  const selected: Array<{ path: string; size: number }> = [];
  let plannedBytes = 0;
  let truncated = Boolean(treeData.truncated);
  let truncationReason: string | undefined = treeData.truncated
    ? "GitHub recursive tree response was truncated by upstream API."
    : undefined;

  for (const candidate of candidates) {
    if (selected.length >= request.maxFiles) {
      truncated = true;
      truncationReason = `Reached maxFiles limit (${request.maxFiles}).`;
      filesSkipped += candidates.length - selected.length;
      break;
    }
    const estimatedBytes = candidate.size > 0 ? candidate.size : 4_000;
    if (plannedBytes + estimatedBytes > request.maxTotalBytes && selected.length > 0) {
      truncated = true;
      truncationReason = `Reached maxTotalBytes budget (${request.maxTotalBytes} bytes).`;
      filesSkipped += 1;
      continue;
    }
    selected.push({ path: candidate.path, size: estimatedBytes });
    plannedBytes += estimatedBytes;
  }

  const scannedFiles: ScannedFile[] = [];
  let totalBytesScanned = 0;
  let secretsRedacted = 0;
  const redactedCategoriesSet = new Set<string>();
  const injectionSignalsSet = new Set<string>();

  if (request.focusNotes) {
    const focusRedaction = redactTextDeterministic(request.focusNotes);
    secretsRedacted += focusRedaction.redactionCount;
    for (const cat of focusRedaction.redactionTypes) {
      redactedCategoriesSet.add(cat);
    }
    for (const sig of focusRedaction.injectionSignals) {
      injectionSignalsSet.add(sig);
    }
  }

  for (let i = 0; i < selected.length; i += FETCH_BATCH_SIZE) {
    if (nowFn() >= deadlineAt - 400) {
      truncated = true;
      truncationReason = "Stopped downloading additional files to stay within request timeout budget.";
      filesSkipped += selected.length - i;
      break;
    }

    const batch = selected.slice(i, i + FETCH_BATCH_SIZE);
    const downloaded = await Promise.all(
      batch.map(async (entry) => {
        const rawUrl = `https://raw.githubusercontent.com/${parsedRepo.owner}/${parsedRepo.repo}/${encodeURIComponent(commitSha)}/${entry.path}`;
        const rawText = await fetchRawFileWithBudget(
          fetchImpl,
          rawUrl,
          githubToken ? { Authorization: `Bearer ${githubToken}` } : {},
          deadlineAt,
        );
        return { entry, rawText };
      }),
    );

    for (const { entry, rawText } of downloaded) {
      if (rawText === null) {
        filesSkipped += 1;
        continue;
      }
      const byteLength = Buffer.byteLength(rawText, "utf8");
      if (byteLength > MAX_SINGLE_FILE_BYTES) {
        filesSkipped += 1;
        continue;
      }
      if (
        totalBytesScanned + byteLength > request.maxTotalBytes &&
        scannedFiles.length > 0
      ) {
        truncated = true;
        truncationReason = `Reached maxTotalBytes budget (${request.maxTotalBytes} bytes).`;
        filesSkipped += 1;
        continue;
      }

      totalBytesScanned += byteLength;
      const redacted = redactTextDeterministic(rawText);
      const injections = detectPromptInjectionSignals(rawText);

      secretsRedacted += redacted.redactionCount;
      for (const cat of redacted.redactionTypes) {
        redactedCategoriesSet.add(cat);
      }
      for (const sig of injections) {
        injectionSignalsSet.add(sig);
      }

      scannedFiles.push({
        path: entry.path,
        size: byteLength,
        redactedText: redacted.sanitizedText,
        redactionCount: redacted.redactionCount,
        redactedCategories: redacted.redactionTypes,
        injectionSignals: injections,
      });
    }
  }

  const staticFindings = analyzeStaticFindings(scannedFiles, request.focusNotes);
  const geminiKey = deps.geminiApiKey ?? process.env.GEMINI_API_KEY;
  const aiFindings = geminiKey
    ? await tryGeminiEnrichment(
        fetchImpl,
        geminiKey,
        `${parsedRepo.owner}/${parsedRepo.repo}`,
        scannedFiles,
        request.focusNotes,
        deadlineAt,
      )
    : [];

  const seenKeys = new Set(
    staticFindings.map((f) => `${f.filePath}:${f.lineHint ?? ""}:${f.category}`),
  );
  const mergedFindings: ScanFinding[] = [...staticFindings];
  for (const extra of aiFindings) {
    const key = `${extra.filePath}:${extra.lineHint ?? ""}:${extra.category}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      mergedFindings.push({
        ...extra,
        id: `AI-${String(mergedFindings.length + 1).padStart(3, "0")}`,
      });
    }
  }

  const bundle = FixHandoffBundleSchema.parse({
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    generatedAt: new Date(nowFn()).toISOString(),
    sourceRepo: {
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      ref: targetRef,
      ...(commitSha.length >= 7 ? { commitSha } : {}),
      url: parsedRepo.canonicalUrl,
    },
    scanLimits: {
      filesScanned: scannedFiles.length,
      filesSkipped,
      totalBytesScanned,
      truncated,
      ...(truncationReason ? { reason: truncationReason } : {}),
    },
    redactionSummary: {
      secretsRedacted,
      redactedCategories: Array.from(redactedCategoriesSet),
      promptInjectionSignals: Array.from(injectionSignalsSet),
    },
    findings: mergedFindings,
    localSetup: {
      requiredEnvVars: ["REPO_ROOT", "OLLAMA_BASE_URL", "OLLAMA_MODEL"],
      suggestedModel: "llama3.2:3b",
      commands: [
        `git clone ${parsedRepo.canonicalUrl}.git`,
        `# Put downloaded handoff.json in your working folder and set REPO_ROOT in packages/local-fixer/.env`,
        `pnpm --filter @sentinel-ops/local-fixer run cli -- import ./handoff.json`,
        `pnpm --filter @sentinel-ops/local-fixer run serve`,
      ],
    },
  });

  if (!deps.bypassCache) {
    scanCache.set(cacheKey, { expiresAt: nowFn() + CACHE_TTL_MS, bundle });
  }

  return bundle;
}
