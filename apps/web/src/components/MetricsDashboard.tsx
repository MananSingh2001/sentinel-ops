"use client";

import type { MetricsSummary, RunRecord } from "@sentinel-ops/shared";
import {
  Clock,
  Cpu,
  DollarSign,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { DEMO_GOLDEN_SCORECARD } from "@/lib/demoStore";

export function MetricsDashboard({
  metrics,
  runs,
}: {
  metrics: MetricsSummary;
  runs: RunRecord[];
}) {
  const localPct = Math.round(metrics.local_route_ratio * 100);
  const cloudPct = metrics.total_runs > 0 ? 100 - localPct : 0;

  const totalFindings = runs.reduce(
    (sum, r) => sum + (r.analysis_output?.findings.length ?? 0),
    0,
  );
  const verifiedCitations = runs.reduce(
    (sum, r) =>
      sum +
      (r.analysis_output?.findings.reduce(
        (fSum, f) => fSum + f.codeCitations.filter((c) => c.verified).length,
        0,
      ) ?? 0),
    0,
  );
  const totalProposedCitations =
    verifiedCitations + metrics.hallucinated_citations_caught;
  const citationValidityPct =
    totalProposedCitations > 0
      ? Math.round((verifiedCitations / totalProposedCitations) * 100)
      : 100;

  const schemaCompletedRuns = runs.filter(
    (r) => r.status === "completed" || r.status === "awaiting_approval",
  ).length;
  const schemaConformancePct =
    runs.length > 0
      ? Math.round((schemaCompletedRuns / runs.length) * 100)
      : 100;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Eval &amp; Cost Observability
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Live hybrid routing split, local-vs-cloud token cost attribution,
          latency percentiles, and guardrail validation metrics.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Local Route Ratio"
          value={`${localPct}%`}
          subtitle={`${metrics.local_runs} local / ${metrics.cloud_runs} cloud`}
          icon={<Cpu className="h-4 w-4 text-emerald-400" />}
        />
        <KpiCard
          title="Estimated Cost Saved"
          value={`$${metrics.cost_savings_usd.toFixed(5)}`}
          subtitle={`Baseline $${metrics.estimated_cloud_baseline_cost_usd.toFixed(5)} vs actual $${metrics.total_cost_usd.toFixed(5)}`}
          icon={<DollarSign className="h-4 w-4 text-sky-400" />}
        />
        <KpiCard
          title="Latency (p50 / p95)"
          value={`${metrics.p50_latency_ms}ms / ${metrics.p95_latency_ms}ms`}
          subtitle={`${metrics.total_runs} total pipeline runs`}
          icon={<Clock className="h-4 w-4 text-amber-400" />}
        />
        <KpiCard
          title="Guardrail & Schema Pass"
          value={`${schemaConformancePct}%`}
          subtitle={`${metrics.hallucinated_citations_caught} hallucinated citations caught`}
          icon={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
        />
      </div>

      {/* Local vs Cloud Split Visualization + Conformance Breakdown */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-100">
            Local Ollama vs. Cloud Gemini Split
          </h2>

          <div className="space-y-2">
            <div className="flex justify-between font-mono text-xs">
              <span className="inline-flex items-center gap-1.5 text-emerald-300">
                <Cpu className="h-3.5 w-3.5" />
                Local Ollama ({localPct}%)
              </span>
              <span className="inline-flex items-center gap-1.5 text-sky-300">
                <Sparkles className="h-3.5 w-3.5" />
                Cloud Gemini ({cloudPct}%)
              </span>
            </div>

            <div className="flex h-4 overflow-hidden rounded-full bg-slate-900">
              <div
                style={{ width: `${localPct}%` }}
                className="bg-emerald-500 transition-all"
              />
              <div
                style={{ width: `${cloudPct}%` }}
                className="bg-sky-500 transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 font-mono text-xs">
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-slate-400">Actual Spend</div>
              <div className="mt-1 text-base font-bold text-white">
                ${metrics.total_cost_usd.toFixed(6)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-slate-400">Pending Patch Gates</div>
              <div className="mt-1 text-base font-bold text-amber-300">
                {metrics.pending_proposals}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-100">
            Citation &amp; Schema Conformance Telemetry
          </h2>
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-slate-800">
              <tr>
                <td className="py-2.5 text-slate-400">Schema Conformance Rate</td>
                <td className="py-2.5 text-right font-mono font-semibold text-emerald-300">
                  {schemaConformancePct}% ({schemaCompletedRuns}/{runs.length})
                </td>
              </tr>
              <tr>
                <td className="py-2.5 text-slate-400">
                  Verified Workspace Citations
                </td>
                <td className="py-2.5 text-right font-mono font-semibold text-sky-300">
                  {verifiedCitations} ({citationValidityPct}% valid pre-strip)
                </td>
              </tr>
              <tr>
                <td className="py-2.5 text-slate-400">
                  Hallucinated Citations Stripped
                </td>
                <td className="py-2.5 text-right font-mono font-semibold text-amber-300">
                  {metrics.hallucinated_citations_caught}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 text-slate-400">Total Findings Emitted</td>
                <td className="py-2.5 text-right font-mono font-semibold text-slate-200">
                  {totalFindings}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Golden Evaluation Suite Scorecard */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Golden Evaluation Scorecard ({DEMO_GOLDEN_SCORECARD.suite_id})
            </h2>
            <p className="text-xs text-slate-400">
              30-case regression suite across 4 buckets from{" "}
              <code className="font-mono text-slate-300">evals/results/latest.json</code>
            </p>
          </div>
          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            {DEMO_GOLDEN_SCORECARD.passed_cases}/{DEMO_GOLDEN_SCORECARD.total_cases} Passed &bull;{" "}
            {DEMO_GOLDEN_SCORECARD.critical_failures} Critical Failures
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 font-mono text-[11px] text-slate-400">
                <th className="py-2 pr-3">Bucket</th>
                <th className="py-2 pr-3">Pass</th>
                <th className="py-2 pr-3">Recall@5</th>
                <th className="py-2 pr-3">Citation</th>
                <th className="py-2 pr-3">Guardrail</th>
                <th className="py-2">Local %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {DEMO_GOLDEN_SCORECARD.per_bucket.map((row) => (
                <tr key={row.bucket}>
                  <td className="py-2 pr-3 text-slate-200">{row.bucket}</td>
                  <td className="py-2 pr-3 text-emerald-300">{row.pass}</td>
                  <td className="py-2 pr-3 text-sky-300">{row.recall}</td>
                  <td className="py-2 pr-3 text-emerald-300">{row.citation}</td>
                  <td className="py-2 pr-3 text-amber-300">{row.guard}</td>
                  <td className="py-2 text-slate-300">{row.local}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
          {title}
        </span>
        {icon}
      </div>
      <div className="mt-2 font-mono text-xl font-bold text-white">
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-400">{subtitle}</div>
    </div>
  );
}
