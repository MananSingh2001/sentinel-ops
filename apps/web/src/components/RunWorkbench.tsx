"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { CreateRunRequest, RunRecord } from "@sentinel-ops/shared";
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  FileCode2,
  FolderGit2,
  Play,
  ShieldAlert,
  Sparkles,
  Terminal,
} from "lucide-react";
import { createRun, listRuns } from "@/lib/api";
import { DEMO_FIXTURES, type DemoFixture } from "@/lib/fixtures";

type InputMode = "pr_diff" | "ci_log" | "local_repo";

export function RunWorkbench({ initialRuns }: { initialRuns: RunRecord[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<InputMode>("pr_diff");
  const [repo, setRepo] = useState("sentinel-ops/core");
  const [title, setTitle] = useState("fix: sanitize user query input");
  const [filePath, setFilePath] = useState("packages/shared/src/schemas/agent.ts");
  const [patchText, setPatchText] = useState(
    "+const safeQuery = db.prepare('SELECT * FROM users WHERE id = ?');",
  );
  const [workflowName, setWorkflowName] = useState("ci-tests");
  const [jobName, setJobName] = useState("integration");
  const [rawLog, setRawLog] = useState(
    "ERROR: Connection terminated due to connection timeout (ETIMEDOUT)",
  );
  const [localRepoPath, setLocalRepoPath] = useState(".");
  const [localQuery, setLocalQuery] = useState("propose_patch approval gate");
  const [enableTools, setEnableTools] = useState(true);
  const [streamLive, setStreamLive] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [activeFixtureId, setActiveFixtureId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunRecord[]>(initialRuns);

  useEffect(() => {
    setRuns(initialRuns);
  }, [initialRuns]);

  async function refreshRuns() {
    try {
      const latest = await listRuns(20);
      setRuns(latest);
    } catch {
      // Non-fatal if offline
    }
  }

  async function submitPayload(payload: CreateRunRequest, fixtureId?: string) {
    setSubmitting(true);
    setActiveFixtureId(fixtureId ?? null);
    setError(null);
    try {
      const res = await createRun(payload, { asyncStream: streamLive });
      await refreshRuns();
      router.push(`/runs/${res.run.run_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
      setActiveFixtureId(null);
    }
  }

  function loadFixtureIntoForm(fixture: DemoFixture) {
    const art = fixture.payload.artifact;
    if (art.kind === "pr_diff") {
      setMode("pr_diff");
      setRepo(art.repo);
      setTitle(art.title);
      const firstFile = art.files[0];
      if (firstFile) {
        setFilePath(firstFile.path);
        setPatchText(firstFile.patch);
      }
    } else if (art.kind === "ci_log") {
      setMode("ci_log");
      setRepo(art.repo);
      setWorkflowName(art.workflowName);
      setJobName(art.jobName);
      setRawLog(art.rawLog);
    }
  }

  function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "pr_diff") {
      const lines = patchText.split(/\r?\n/);
      const additions = lines.filter((l) => l.startsWith("+")).length;
      const deletions = lines.filter((l) => l.startsWith("-")).length;
      void submitPayload({
        enableAgentTools: enableTools,
        artifact: {
          kind: "pr_diff",
          repo: repo.trim() || "sentinel-ops/demo",
          prNumber: Math.floor(100 + Math.random() * 899),
          title: title.trim() || "PR Review Run",
          author: "engineer@sentinel-ops.local",
          baseSha: "a1b2c3d",
          headSha: "e4f5a6b",
          files: [
            {
              path: filePath.trim() || "src/index.ts",
              status: "modified",
              additions,
              deletions,
              patch: patchText,
            },
          ],
        },
      });
      return;
    }

    if (mode === "ci_log") {
      void submitPayload({
        enableAgentTools: enableTools,
        artifact: {
          kind: "ci_log",
          repo: repo.trim() || "sentinel-ops/demo",
          workflowName: workflowName.trim() || "ci",
          jobName: jobName.trim() || "test",
          runId: `run-${Date.now()}`,
          commitSha: "a1b2c3d",
          exitCode: 1,
          rawLog,
        },
      });
      return;
    }

    void submitPayload({
      enableAgentTools: enableTools,
      artifact: {
        kind: "local_repo",
        repoPath: localRepoPath.trim() || ".",
        ...(localQuery.trim() ? { query: localQuery.trim() } : {}),
      },
    });
  }

  return (
    <div className="space-y-8">
      <section className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Run Workbench
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Submit a PR diff, CI failure log, or local repository inspection to
            the hybrid Ollama + Gemini policy pipeline.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300">
            <Cpu className="h-3.5 w-3.5" />
            Local: llama3.2:3b (ctx &le; 4096)
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-sky-300">
            <Sparkles className="h-3.5 w-3.5" />
            Cloud: Gemini Escalation
          </span>
          <Link
            href="/scan"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
          >
            Scan Public GitHub Repo
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>

      {/* 3 One-Click Demo Fixtures */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            One-Click Demo Fixtures
          </h2>
          <span className="text-xs text-slate-500">
            Pre-configured scenarios exercising redaction, RRF, routing, &amp; guardrails
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {DEMO_FIXTURES.map((fixture) => {
            const isRunning = submitting && activeFixtureId === fixture.id;
            return (
              <div
                key={fixture.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0f1624] p-4 transition hover:border-slate-700"
              >
                <div className="space-y-2.5">
                  <div className="inline-block rounded bg-slate-800/90 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                    {fixture.badge}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {fixture.label}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-400">
                    {fixture.description}
                  </p>
                  <ul className="space-y-1 pt-1 text-[11px] text-slate-400">
                    {fixture.expectedSignals.map((sig) => (
                      <li key={sig} className="flex items-start gap-1.5">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                        <span>{sig}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-slate-800/80 pt-3">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitPayload(fixture.payload, fixture.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isRunning ? "Running..." : "Run Fixture"}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => loadFixtureIntoForm(fixture)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-300 transition hover:bg-slate-800"
                  >
                    Load
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <p className="font-semibold">Run execution failed</p>
            <p className="mt-0.5 font-mono text-xs text-rose-300">{error}</p>
          </div>
        </div>
      )}

      {/* Custom Submission Form + Recent Runs */}
      <div className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleCustomSubmit}
          className="space-y-4 rounded-xl border border-slate-800 bg-[#0f1624] p-5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Custom Artifact Submission
            </h2>
            <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
              {(
                [
                  { id: "pr_diff", label: "PR Diff", icon: FileCode2 },
                  { id: "ci_log", label: "CI Log", icon: Terminal },
                  { id: "local_repo", label: "Local Repo", icon: FolderGit2 },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMode(tab.id)}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                      active
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {mode !== "local_repo" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Repository
              </label>
              <input
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                placeholder="org/repository"
              />
            </div>
          )}

          {mode === "pr_diff" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    PR Title
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    Changed File Path
                  </label>
                  <input
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Unified Diff / Patch
                </label>
                <textarea
                  rows={7}
                  value={patchText}
                  onChange={(e) => setPatchText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === "ci_log" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    Workflow Name
                  </label>
                  <input
                    value={workflowName}
                    onChange={(e) => setWorkflowName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    Job Name
                  </label>
                  <input
                    value={jobName}
                    onChange={(e) => setJobName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Raw CI Failure Log
                </label>
                <textarea
                  rows={7}
                  value={rawLog}
                  onChange={(e) => setRawLog(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === "local_repo" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Local Repository Path
                </label>
                <input
                  value={localRepoPath}
                  onChange={(e) => setLocalRepoPath(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Investigation Query
                </label>
                <input
                  value={localQuery}
                  onChange={(e) => setLocalQuery(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={enableTools}
                  onChange={(e) => setEnableTools(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 accent-emerald-500"
                />
                Enable bounded MCP tools (max_steps = 6)
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={streamLive}
                  onChange={(e) => setStreamLive(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 accent-sky-500"
                />
                Stream Live (SSE)
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {submitting ? "Executing Pipeline..." : "Submit Run"}
            </button>
          </div>
        </form>

        {/* Recent Runs List */}
        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Recent Pipeline Runs
            </h2>
            <span className="font-mono text-xs text-slate-500">
              {runs.length} recorded
            </span>
          </div>

          {runs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              No runs executed yet. Click any one-click fixture above to inspect
              a live trace waterfall.
            </div>
          ) : (
            <div className="space-y-2.5">
              {runs.map((run) => (
                <Link
                  key={run.run_id}
                  href={`/runs/${run.run_id}`}
                  className="block rounded-lg border border-slate-800/90 bg-slate-950/70 p-3 transition hover:border-slate-600 hover:bg-slate-900/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                        {run.artifact_kind}
                      </span>
                      <StatusBadge status={run.status} />
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                    <span>{run.run_id.slice(0, 8)}</span>
                    <span>&bull;</span>
                    <span
                      className={
                        run.routing_tier === "ollama"
                          ? "text-emerald-400"
                          : "text-sky-400"
                      }
                    >
                      {run.routing_tier === "ollama" ? "Ollama 3B" : "Cloud Gemini"}
                      {run.escalated ? " (Escalated)" : ""}
                    </span>
                    {run.total_latency_ms !== undefined && (
                      <>
                        <span>&bull;</span>
                        <span>{run.total_latency_ms}ms</span>
                      </>
                    )}
                    {run.redaction_report.promptInjectionDetected && (
                      <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                        <ShieldAlert className="h-3 w-3" />
                        Injection Flagged
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: RunRecord["status"] }) {
  const styles: Record<RunRecord["status"], string> = {
    running: "bg-sky-500/20 text-sky-300 border-sky-500/30",
    awaiting_approval: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    completed: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    failed: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  };
  return (
    <span
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${styles[status]}`}
    >
      {status}
    </span>
  );
}
