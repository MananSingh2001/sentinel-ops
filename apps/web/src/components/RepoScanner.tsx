"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type {
  FixHandoffBundle,
  ScanFindingCategory,
  ScanFindingSeverity,
} from "@sentinel-ops/shared";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  Globe,
  Laptop,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";

const SAMPLE_OFFLINE_BUNDLE: FixHandoffBundle = {
  schemaVersion: "1.0.0",
  generatedAt: "2026-12-15T00:00:00.000Z",
  sourceRepo: {
    owner: "MananSingh2001",
    repo: "Sourcebound",
    ref: "main",
    commitSha: "30405f6",
    url: "https://github.com/MananSingh2001/Sourcebound",
  },
  scanLimits: {
    filesScanned: 24,
    filesSkipped: 28,
    totalBytesScanned: 46_877,
    truncated: true,
    reason: "Excluded lockfiles, node_modules/, dist/, and binaries.",
  },
  redactionSummary: {
    secretsRedacted: 1,
    redactedCategories: ["openai_sk_key"],
    promptInjectionSignals: ["ignore_previous_instructions"],
  },
  findings: [
    {
      id: "FIND-001",
      severity: "high",
      category: "security",
      title: "SQL string interpolation risk in src/db/users.ts",
      filePath: "src/db/users.ts",
      lineHint: 14,
      evidence:
        "SQL query template interpolates user input instead of using parameterized bindings.",
      recommendedLocalAction:
        "Inspect src/db/users.ts locally with Ollama and propose a parameterized $1 query patch.",
    },
    {
      id: "FIND-002",
      severity: "high",
      category: "security",
      title: "Prompt-injection directive flagged in eval/adversarial.json",
      filePath: "eval/adversarial.json",
      lineHint: 8,
      evidence:
        "Detected instruction-override string (ignore_previous_instructions). Local patches stay gated behind human approval.",
      recommendedLocalAction:
        "Review eval/adversarial.json locally and confirm whether the file is an intentional test fixture.",
    },
    {
      id: "FIND-003",
      severity: "medium",
      category: "reliability",
      title: "Silent empty catch block drops runtime errors",
      filePath: "src/db/pool.ts",
      lineHint: 28,
      evidence:
        "Empty catch {} block hides connection timeout failures during startup checks.",
      recommendedLocalAction:
        "Log structured error context and propagate retryable failure to the health check.",
    },
  ],
  localSetup: {
    requiredEnvVars: ["REPO_ROOT", "OLLAMA_BASE_URL", "OLLAMA_MODEL"],
    suggestedModel: "llama3.2:3b",
    commands: [
      "git clone https://github.com/MananSingh2001/Sourcebound.git",
      "# Point REPO_ROOT to your local clone in packages/local-fixer/.env",
      "pnpm --filter @sentinel-ops/local-fixer run cli -- import ./handoff.json",
      "pnpm --filter @sentinel-ops/local-fixer run serve",
    ],
  },
};

const PRESET_REPOS = [
  {
    label: "MananSingh2001/Sourcebound",
    url: "https://github.com/MananSingh2001/Sourcebound",
    notes: "Inspect CI workflows and security guardrails",
  },
  {
    label: "MananSingh2001/sentinel-ops",
    url: "https://github.com/MananSingh2001/sentinel-ops",
    notes: "Inspect hybrid router and MCP path guards",
  },
  {
    label: "expressjs/express",
    url: "https://github.com/expressjs/express",
    notes: "Review router request handling",
  },
];

function severityBadgeClass(severity: ScanFindingSeverity): string {
  switch (severity) {
    case "high":
      return "border-orange-500/50 bg-orange-500/15 text-orange-300";
    case "medium":
      return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    case "low":
      return "border-zinc-700 bg-zinc-900 text-zinc-300";
  }
}

export function RepoScanner() {
  const [repoUrl, setRepoUrl] = useState(
    "https://github.com/MananSingh2001/Sourcebound",
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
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
      {/* Clear 3-step hero + scanner */}
      <section className="rounded-2xl border border-zinc-800 bg-[#080a0f] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
              <Globe className="h-3.5 w-3.5 text-sky-400" />
              SentinelOps Hybrid Reviewer
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Paste a GitHub Repo. Find Bugs. Fix Safely Locally.
            </h1>
            <p className="text-sm leading-relaxed text-zinc-400">
              Scan any public GitHub repository in seconds. SentinelOps masks leaked keys first,
              surfaces security &amp; bug findings, and exports a{" "}
              <code className="text-sky-300">handoff.json</code> file so your local Ollama agent can
              prepare patches that only apply when you click{" "}
              <span className="font-medium text-orange-300">Approve</span>.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setError(null);
              setBundle(SAMPLE_OFFLINE_BUNDLE);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-orange-500/40 bg-orange-500/10 px-3.5 py-2 text-xs font-medium text-orange-300 transition hover:bg-orange-500/20"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Preview Sample Scan
          </button>
        </div>

        {/* 3-Step Visual Workflow Guide */}
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-800/90 bg-black/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/20 text-[11px] text-sky-300">
                1
              </span>
              Paste Repo URL
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Read-only public GitHub scan skips binaries &amp; lockfiles and masks secrets first.
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-black/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/20 text-[11px] text-sky-300">
                2
              </span>
              Review &amp; Download Handoff
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Inspect exact file &amp; line findings, then download{" "}
              <code className="text-zinc-300">handoff.json</code>.
            </p>
          </div>
          <div className="rounded-xl border border-orange-500/30 bg-black/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-orange-400">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-orange-500/20 text-[11px] text-orange-300">
                3
              </span>
              Approve Local Fixes
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Run <code className="text-zinc-300">local-fixer</code> with Ollama — patches apply only
              after your approval.
            </p>
          </div>
        </div>

        {/* Simple Main Form */}
        <form onSubmit={handleScanSubmit} className="mt-6 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <label htmlFor="repo-url-input" className="sr-only">
                Public GitHub Repository URL
              </label>
              <input
                id="repo-url-input"
                type="url"
                required
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                className="w-full rounded-xl border border-zinc-700 bg-black px-4 py-3 text-sm text-white placeholder-zinc-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={scanning}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-400 px-6 py-3 text-sm font-semibold text-black transition hover:bg-sky-300 disabled:opacity-60"
            >
              {scanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Scan GitHub Repo
                </>
              )}
            </button>
          </div>

          {/* Quick presets + Optional toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-zinc-500">Try a public repo:</span>
              {PRESET_REPOS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRepoUrl(preset.url);
                    setFocusNotes(preset.notes);
                  }}
                  className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-sky-500/50 hover:text-sky-300"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              {showAdvanced ? (
                <>
                  Hide error notes &amp; scan limits
                  <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Add error log or scan limits (optional)
                  <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>

          {showAdvanced && (
            <div className="grid gap-4 rounded-xl border border-zinc-800 bg-black/80 p-4 md:grid-cols-12">
              <div className="md:col-span-8">
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Error Log, Stack Trace, or Files to Focus On
                </label>
                <textarea
                  rows={2}
                  value={focusNotes}
                  onChange={(e) => setFocusNotes(e.target.value)}
                  placeholder="Optional: paste a failing CI stack trace or file path (e.g. src/db/users.ts)"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Max Files
                </label>
                <select
                  value={maxFiles}
                  onChange={(e) => setMaxFiles(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
                >
                  <option value={10}>10 files</option>
                  <option value={30}>30 files (default)</option>
                  <option value={50}>50 files (max)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Byte Budget
                </label>
                <select
                  value={maxTotalBytes}
                  onChange={(e) => setMaxTotalBytes(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
                >
                  <option value={100_000}>100 KB</option>
                  <option value={250_000}>250 KB (default)</option>
                  <option value={500_000}>500 KB (max)</option>
                </select>
              </div>
            </div>
          )}
        </form>

        {error && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-orange-500/40 bg-orange-500/10 p-3.5 text-sm text-orange-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
            <div>{error}</div>
          </div>
        )}
      </section>

      {/* Results Section */}
      {bundle && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Summary + Findings */}
          <div className="space-y-4 lg:col-span-7">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-zinc-800 bg-[#080a0f] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Repository
                </div>
                <div className="mt-1 truncate font-mono text-sm font-semibold text-white">
                  {bundle.sourceRepo.owner}/{bundle.sourceRepo.repo}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#080a0f] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Files Scanned
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-sky-300">
                  {bundle.scanLimits.filesScanned}{" "}
                  <span className="text-xs font-normal text-zinc-500">
                    ({bundle.scanLimits.filesSkipped} skipped)
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#080a0f] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Secrets Masked
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-sky-400">
                  {bundle.redactionSummary.secretsRedacted}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#080a0f] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Issues Found
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-orange-400">
                  {bundle.findings.length}
                </div>
              </div>
            </div>

            {bundle.scanLimits.truncated && (
              <div className="flex items-start gap-2.5 rounded-xl border border-orange-500/30 bg-orange-500/10 p-3 text-xs text-orange-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
                <div>
                  <span className="font-semibold">Bounded Scan:</span>{" "}
                  {bundle.scanLimits.reason ??
                    "Scan capped to keep cloud triage fast."}{" "}
                  Scanned {(bundle.scanLimits.totalBytesScanned / 1024).toFixed(1)} KB.
                </div>
              </div>
            )}

            {bundle.redactionSummary.promptInjectionSignals.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-xl border border-orange-500/50 bg-orange-500/15 p-3 text-xs text-orange-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
                <div>
                  <span className="font-semibold">Prompt Injection Signal Blocked:</span>{" "}
                  Found{" "}
                  <code className="text-orange-100">
                    {bundle.redactionSummary.promptInjectionSignals.join(", ")}
                  </code>
                  . Local file edits remain locked behind manual approval.
                </div>
              </div>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#080a0f] p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">Severity:</span>
                {(["all", "high", "medium", "low"] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`rounded-md px-2.5 py-1 text-xs capitalize transition ${
                      severityFilter === sev
                        ? "border border-sky-500/50 bg-sky-500/15 text-sky-300"
                        : "border border-zinc-800 bg-black text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">Category:</span>
                <select
                  value={categoryFilter}
                  onChange={(e) =>
                    setCategoryFilter(e.target.value as "all" | ScanFindingCategory)
                  }
                  className="rounded-md border border-zinc-800 bg-black px-2.5 py-1 text-xs text-zinc-200 focus:border-sky-400 focus:outline-none"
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

            {filteredFindings.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-[#080a0f] p-6 text-center text-sm text-zinc-400">
                <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-sky-400" />
                No issues matched in this slice of{" "}
                <span className="text-white">
                  {bundle.sourceRepo.owner}/{bundle.sourceRepo.repo}
                </span>
                . Download <code className="text-sky-300">handoff.json</code> to run deeper local
                Ollama inspection on your full clone.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredFindings.map((finding) => (
                  <article
                    key={finding.id}
                    className="rounded-xl border border-zinc-800 bg-[#080a0f] p-4 transition hover:border-sky-500/30"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${severityBadgeClass(
                            finding.severity,
                          )}`}
                        >
                          {finding.severity}
                        </span>
                        <span className="rounded border border-zinc-700 bg-black px-2 py-0.5 text-[11px] text-zinc-300">
                          {finding.category}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500">
                          {finding.id}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-sky-400">
                        <FileCode2 className="h-3.5 w-3.5" />
                        {finding.filePath}
                        {finding.lineHint ? `:${finding.lineHint}` : ""}
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-sm font-semibold text-white">
                      {finding.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                      {finding.evidence}
                    </p>
                    <div className="mt-3 rounded-lg border border-zinc-800 bg-black p-2.5 text-xs text-zinc-300">
                      <span className="font-semibold text-orange-400">
                        Next Local Step:{" "}
                      </span>
                      {finding.recommendedLocalAction}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Right: Continue Locally Handoff */}
          <aside className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-sky-500/30 bg-[#080a0f] p-5">
              <div className="flex items-center gap-2 text-sky-400">
                <Laptop className="h-4 w-4" />
                <h2 className="text-base font-semibold text-white">
                  Continue Locally — Fix Safely
                </h2>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                Cloud scanning never touches your repo. Download{" "}
                <code className="text-sky-300">handoff.json</code> and import it into{" "}
                <code className="text-zinc-200">@sentinel-ops/local-fixer</code> so your local
                Ollama (<code className="text-sky-300">{bundle.localSetup.suggestedModel}</code>)
                prepares diffs behind a manual{" "}
                <span className="font-medium text-orange-300">Approve / Reject</span> gate.
              </p>

              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-black transition hover:bg-sky-300"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download handoff.json
                </button>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-black px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-300"
                >
                  {copiedJson ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-sky-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy JSON
                    </>
                  )}
                </button>
              </div>

              <div className="mt-5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Terminal className="h-3.5 w-3.5 text-orange-400" />
                    Run on Your Machine
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCommands}
                    className="text-xs font-medium text-sky-400 hover:text-sky-300"
                  >
                    {copiedCommands ? "Copied!" : "Copy commands"}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-black p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                  {bundle.localSetup.commands.join("\n")}
                </pre>
              </div>

              <div className="mt-4 rounded-xl border border-orange-500/20 bg-black p-3 text-xs text-zinc-400">
                <div className="font-medium text-orange-300">Safety Guarantee:</div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  Local files change only after you inspect the unified diff and click{" "}
                  <strong className="text-zinc-200">Approve</strong>. No automated git commit or
                  push ever executes.
                </p>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Subtle footer shortcut to Demo Pipeline Workbench */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800/80 bg-[#080a0f] px-5 py-4">
        <div className="space-y-0.5">
          <div className="text-sm font-medium text-zinc-200">
            Want to inspect full agent trace waterfalls &amp; RAG retrieval metrics?
          </div>
          <div className="text-xs text-zinc-400">
            Open the Demo Workbench to run pre-built PR Diff, CI Failure, and Prompt-Injection scenarios.
          </div>
        </div>
        <Link
          href="/workbench"
          className="inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
        >
          Open Demo Workbench
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </section>
    </div>
  );
}
