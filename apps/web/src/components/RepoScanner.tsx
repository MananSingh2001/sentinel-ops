"use client";

import { useMemo, useState } from "react";
import type {
  FixHandoffBundle,
  ScanFindingCategory,
  ScanFindingSeverity,
} from "@sentinel-ops/shared";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  Globe,
  Laptop,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";

const SAMPLE_OFFLINE_BUNDLE: FixHandoffBundle = {
  schemaVersion: "1.0.0",
  generatedAt: "2026-12-15T00:00:00.000Z",
  sourceRepo: {
    owner: "MananSingh2001",
    repo: "sentinel-ops",
    ref: "main",
    commitSha: "f6f9620",
    url: "https://github.com/MananSingh2001/sentinel-ops",
  },
  scanLimits: {
    filesScanned: 18,
    filesSkipped: 42,
    totalBytesScanned: 84_210,
    truncated: true,
    reason: "Demo preview excluded lockfiles, dist/, node_modules/, and binaries.",
  },
  redactionSummary: {
    secretsRedacted: 2,
    redactedCategories: ["openai_sk_key", "aws_access_key"],
    promptInjectionSignals: ["ignore_previous_instructions"],
  },
  findings: [
    {
      id: "FIND-001",
      severity: "high",
      category: "security",
      title: "SQL query string interpolation detected in src/db/users.ts",
      filePath: "src/db/users.ts",
      lineHint: 14,
      evidence:
        "SQL statement interpolates req.query.id inside template literal instead of parameterized binding.",
      recommendedLocalAction:
        "Inspect src/db/users.ts:1-40 via MCP read_file_lines and propose a parameterized query patch.",
    },
    {
      id: "FIND-002",
      severity: "high",
      category: "security",
      title: "Hardcoded API credential redacted pre-LLM in src/config/keys.ts",
      filePath: "src/config/keys.ts",
      lineHint: 3,
      evidence:
        "Pre-LLM redactor masked [REDACTED_SK_KEY_1] and [REDACTED_AWS_KEY_1] before analysis.",
      recommendedLocalAction:
        "Replace embedded secret literals with process.env lookups and rotate exposed credentials.",
    },
    {
      id: "FIND-003",
      severity: "medium",
      category: "reliability",
      title: "Empty catch block silently drops Postgres connection errors",
      filePath: "src/db/pool.ts",
      lineHint: 28,
      evidence:
        "Empty catch {} block hides connection pool ETIMEDOUT errors during readiness checks.",
      recommendedLocalAction:
        "Log structured error context and propagate retryable failure to the health endpoint.",
    },
  ],
  localSetup: {
    requiredEnvVars: ["REPO_ROOT", "OLLAMA_BASE_URL", "OLLAMA_MODEL"],
    suggestedModel: "llama3.2:3b",
    commands: [
      "git clone https://github.com/MananSingh2001/sentinel-ops.git",
      "pnpm --filter @sentinel-ops/local-fixer run cli -- import ./handoff.json",
      "pnpm --filter @sentinel-ops/local-fixer run serve",
    ],
  },
};

const PRESET_REPOS = [
  {
    label: "MananSingh2001/sentinel-ops",
    url: "https://github.com/MananSingh2001/sentinel-ops",
    notes: "Inspect agent router and MCP guardrails",
  },
  {
    label: "expressjs/express (v5)",
    url: "https://github.com/expressjs/express",
    notes: "Check lib/request.js and router error handling",
  },
  {
    label: "fastify/fastify",
    url: "https://github.com/fastify/fastify",
    notes: "Review server lifecycle and schema validation",
  },
];

function severityBadgeClass(severity: ScanFindingSeverity): string {
  switch (severity) {
    case "high":
      return "border-rose-500/40 bg-rose-500/10 text-rose-300";
    case "medium":
      return "border-amber-500/40 bg-amber-500/10 text-amber-300";
    case "low":
      return "border-sky-500/40 bg-sky-500/10 text-sky-300";
  }
}

export function RepoScanner() {
  const [repoUrl, setRepoUrl] = useState(
    "https://github.com/MananSingh2001/sentinel-ops",
  );
  const [focusNotes, setFocusNotes] = useState("");
  const [maxFiles, setMaxFiles] = useState(30);
  const [maxTotalBytes, setMaxTotalBytes] = useState(250_000);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<FixHandoffBundle | null>(null);
  const [severityFilter, setSeverityFilter] = useState<"all" | ScanFindingSeverity>(
    "all",
  );
  const [categoryFilter, setCategoryFilter] = useState<"all" | ScanFindingCategory>(
    "all",
  );
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedCommands, setCopiedCommands] = useState(false);

  const filteredFindings = useMemo(() => {
    if (!bundle) return [];
    return bundle.findings.filter((f) => {
      if (severityFilter !== "all" && f.severity !== severityFilter) {
        return false;
      }
      if (categoryFilter !== "all" && f.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [bundle, severityFilter, categoryFilter]);

  async function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    setScanning(true);
    setError(null);
    setCopiedJson(false);

    try {
      const response = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repoUrl,
          ...(focusNotes.trim() ? { focusNotes: focusNotes.trim() } : {}),
          maxFiles,
          maxTotalBytes,
        }),
      });
      const data = (await response.json()) as
        | FixHandoffBundle
        | { error?: string };

      if (!response.ok) {
        setError(
          "error" in data && data.error
            ? data.error
            : `Scan failed with HTTP ${response.status}.`,
        );
        return;
      }

      setBundle(data as FixHandoffBundle);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Network error while scanning repository.",
      );
    } finally {
      setScanning(false);
    }
  }

  function handleDownloadJson() {
    if (!bundle) return;
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `handoff-${bundle.sourceRepo.owner}-${bundle.sourceRepo.repo}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyJson() {
    if (!bundle) return;
    await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  }

  async function handleCopyCommands() {
    if (!bundle) return;
    await navigator.clipboard.writeText(bundle.localSetup.commands.join("\n"));
    setCopiedCommands(true);
    setTimeout(() => setCopiedCommands(false), 2000);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="rounded-xl border border-slate-800 bg-[#0d1320] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <Globe className="h-3.5 w-3.5" />
              Hosted Public-Repo Scanner & Local Fix Handoff (v1.0.0)
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
              Scan a Public GitHub Repository & Continue Locally
            </h1>
            <p className="max-w-3xl text-sm text-slate-400">
              Paste any public <code className="text-slate-300">https://github.com/owner/repo</code>{" "}
              URL. SentinelOps filters binaries and lockfiles, masks secrets/PII before any model
              inspection, surfaces prioritized findings, and exports a{" "}
              <code className="text-slate-300">handoff.json</code> bundle for your Slim Local
              Fixer (Ollama <code className="text-slate-300">llama3.2:3b</code> + MCP Approval Queue).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setBundle(SAMPLE_OFFLINE_BUNDLE);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Load Instant Sample Handoff
          </button>
        </div>

        {/* Presets */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-400">Quick public presets:</span>
          {PRESET_REPOS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setRepoUrl(preset.url);
                setFocusNotes(preset.notes);
              }}
              className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Form */}
        <form onSubmit={handleScanSubmit} className="mt-5 grid gap-4 md:grid-cols-12">
          <div className="md:col-span-8">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Public GitHub Repository URL (optional <code>@branch</code> or <code>/tree/branch</code>)
            </label>
            <input
              type="url"
              required
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              className="w-full rounded-lg border border-slate-700 bg-[#090d16] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Max Files (Cap 50)
            </label>
            <select
              value={maxFiles}
              onChange={(e) => setMaxFiles(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-[#090d16] px-3 py-2.5 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value={10}>10 files</option>
              <option value={30}>30 files (default)</option>
              <option value={50}>50 files (max)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Byte Budget
            </label>
            <select
              value={maxTotalBytes}
              onChange={(e) => setMaxTotalBytes(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-[#090d16] px-3 py-2.5 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value={100_000}>100 KB</option>
              <option value={250_000}>250 KB (default)</option>
              <option value={500_000}>500 KB (max)</option>
            </select>
          </div>

          <div className="md:col-span-12">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Optional Error Stack Trace, CI Log, or PR Context (prioritizes matching files)
            </label>
            <textarea
              rows={3}
              value={focusNotes}
              onChange={(e) => setFocusNotes(e.target.value)}
              placeholder="Paste failing test output, file paths (e.g. src/db/users.ts), or PR description..."
              className="w-full rounded-lg border border-slate-700 bg-[#090d16] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-12">
            <p className="text-xs text-slate-400">
              SSRF-guarded: strictly allows public <code className="text-slate-300">https://github.com</code>{" "}
              repositories. Skips lockfiles, binaries, <code>node_modules</code>, and{" "}
              <code>.env*</code> secrets.
            </p>
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {scanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning Public Repo...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Run Public Scan
                </>
              )}
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-4 flex items-start gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>{error}</div>
          </div>
        )}
      </section>

      {/* Results */}
      {bundle && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Findings & Scan Summary */}
          <div className="space-y-4 lg:col-span-7">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-[#0d1320] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Target Commit
                </div>
                <div className="mt-1 truncate font-mono text-sm font-semibold text-slate-100">
                  {bundle.sourceRepo.ref} @{" "}
                  {(bundle.sourceRepo.commitSha ?? "HEAD").slice(0, 7)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0d1320] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Files Scanned
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                  {bundle.scanLimits.filesScanned}{" "}
                  <span className="text-xs font-normal text-slate-400">
                    ({bundle.scanLimits.filesSkipped} skipped)
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0d1320] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Secrets Masked
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-emerald-300">
                  {bundle.redactionSummary.secretsRedacted}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0d1320] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Findings
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-amber-300">
                  {bundle.findings.length}
                </div>
              </div>
            </div>

            {bundle.scanLimits.truncated && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <span className="font-semibold">Bounded Scan Notice:</span>{" "}
                  {bundle.scanLimits.reason ??
                    "Scan stopped at budget limits to keep serverless triage fast."}{" "}
                  Scanned {(bundle.scanLimits.totalBytesScanned / 1024).toFixed(1)} KB.
                </div>
              </div>
            )}

            {bundle.redactionSummary.promptInjectionSignals.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div>
                  <span className="font-semibold">Prompt Injection Signal Blocked:</span>{" "}
                  Detected{" "}
                  <code className="text-rose-100">
                    {bundle.redactionSummary.promptInjectionSignals.join(", ")}
                  </code>
                  . Local patch generation stays strictly human-gated.
                </div>
              </div>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0d1320] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Severity:</span>
                {(["all", "high", "medium", "low"] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`rounded-md px-2.5 py-1 text-xs capitalize transition ${
                      severityFilter === sev
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                        : "border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Category:</span>
                <select
                  value={categoryFilter}
                  onChange={(e) =>
                    setCategoryFilter(e.target.value as "all" | ScanFindingCategory)
                  }
                  className="rounded-md border border-slate-700 bg-[#090d16] px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="all">All categories</option>
                  <option value="security">security</option>
                  <option value="bug">bug</option>
                  <option value="reliability">reliability</option>
                  <option value="config">config</option>
                  <option value="maintainability">maintainability</option>
                </select>
              </div>
            </div>

            {/* Findings List */}
            {filteredFindings.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-6 text-center text-sm text-slate-400">
                No findings matched the active filters across the scanned slice of{" "}
                <span className="text-slate-200">
                  {bundle.sourceRepo.owner}/{bundle.sourceRepo.repo}
                </span>
                . Export the handoff bundle to perform deeper inspection locally with Ollama.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredFindings.map((finding) => (
                  <article
                    key={finding.id}
                    className="rounded-xl border border-slate-800 bg-[#0d1320] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium uppercase ${severityBadgeClass(
                            finding.severity,
                          )}`}
                        >
                          {finding.severity}
                        </span>
                        <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                          {finding.category}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {finding.id}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-300">
                        <FileCode2 className="h-3.5 w-3.5" />
                        {finding.filePath}
                        {finding.lineHint ? `:${finding.lineHint}` : ""}
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-sm font-semibold text-slate-100">
                      {finding.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {finding.evidence}
                    </p>
                    <div className="mt-3 rounded-lg border border-slate-800/80 bg-[#090d16] p-2.5 text-xs text-slate-300">
                      <span className="font-semibold text-emerald-400">
                        Recommended Local Action:{" "}
                      </span>
                      {finding.recommendedLocalAction}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Right: Continue Locally Handoff Panel */}
          <aside className="space-y-4 lg:col-span-5">
            <div className="rounded-xl border border-emerald-500/30 bg-[#0d1320] p-5">
              <div className="flex items-center gap-2 text-emerald-400">
                <Laptop className="h-4 w-4" />
                <h2 className="text-base font-semibold text-slate-100">
                  Continue Locally — Fix Handoff
                </h2>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                The hosted scanner stays read-only. Download{" "}
                <code className="text-slate-200">handoff.json</code> and pass it into the
                Slim Local Fixer (<code className="text-slate-200">@sentinel-ops/local-fixer</code>)
                on your machine so Ollama (<code className="text-slate-200">{bundle.localSetup.suggestedModel}</code>)
                can verify exact file lines via MCP tools and stage patches behind{" "}
                <code className="text-amber-300">PENDING_APPROVAL</code>.
              </p>

              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-medium text-slate-950 transition hover:bg-emerald-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download handoff.json
                </button>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500"
                >
                  {copiedJson ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied JSON
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Bundle JSON
                    </>
                  )}
                </button>
              </div>

              <div className="mt-5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                    Local CLI Sequence
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCommands}
                    className="text-xs text-emerald-400 hover:text-emerald-300"
                  >
                    {copiedCommands ? "Copied!" : "Copy commands"}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#090d16] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {bundle.localSetup.commands.join("\n")}
                </pre>
              </div>

              <div className="mt-4 rounded-lg border border-slate-800 bg-[#090d16] p-3 text-xs text-slate-400">
                <div className="font-medium text-slate-200">Required Local Env Vars:</div>
                <div className="mt-1 font-mono text-[11px] text-emerald-300">
                  {bundle.localSetup.requiredEnvVars.join(" • ")}
                </div>
                <div className="mt-2 text-[11px] text-slate-400">
                  Patches apply to disk only after explicit approval in the local queue. No
                  automated Git commits or pushes ever run.
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
