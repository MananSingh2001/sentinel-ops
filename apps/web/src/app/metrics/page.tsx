import type { MetricsSummary, RunRecord } from "@sentinel-ops/shared";
import { MetricsDashboard } from "@/components/MetricsDashboard";
import { getMetrics, listRuns } from "@/lib/api";

export const dynamic = "force-dynamic";

const EMPTY_METRICS: MetricsSummary = {
  total_runs: 0,
  local_runs: 0,
  cloud_runs: 0,
  local_route_ratio: 0,
  total_cost_usd: 0,
  estimated_cloud_baseline_cost_usd: 0,
  cost_savings_usd: 0,
  p50_latency_ms: 0,
  p95_latency_ms: 0,
  pending_proposals: 0,
  hallucinated_citations_caught: 0,
};

export default async function MetricsPage() {
  let metrics = EMPTY_METRICS;
  let runs: RunRecord[] = [];

  try {
    const [m, r] = await Promise.all([getMetrics(), listRuns(50)]);
    metrics = m;
    runs = r;
  } catch {
    // Render empty telemetry cleanly when API is offline
  }

  return <MetricsDashboard metrics={metrics} runs={runs} />;
}
