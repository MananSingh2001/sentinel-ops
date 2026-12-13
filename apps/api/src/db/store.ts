import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import type { ApprovalStore } from "@sentinel-ops/mcp-repo-server";
import {
  MetricsSummarySchema,
  PatchProposalRecordSchema,
  RunRecordSchema,
  TraceStepRecordSchema,
  type ApprovalStatus,
  type MetricsSummary,
  type PatchProposalRecord,
  type RunRecord,
  type TraceStepRecord,
} from "@sentinel-ops/shared";

export interface RunStore extends ApprovalStore {
  migrate(): Promise<void>;
  createRun(run: RunRecord): Promise<void>;
  updateRun(run: RunRecord): Promise<void>;
  appendTraceStep(step: TraceStepRecord): Promise<void>;
  getRun(
    runId: string,
  ): Promise<{ run: RunRecord; steps: TraceStepRecord[] } | null>;
  listRuns(limit?: number): Promise<RunRecord[]>;
  getMetrics(): Promise<MetricsSummary>;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? 0;
}

export class InMemoryRunStore implements RunStore {
  private readonly runs = new Map<string, RunRecord>();
  private readonly stepsByRun = new Map<string, TraceStepRecord[]>();
  private readonly proposals = new Map<string, PatchProposalRecord>();

  async migrate(): Promise<void> {
    // No-op for in-memory store
  }

  async createRun(run: RunRecord): Promise<void> {
    const parsed = RunRecordSchema.parse(run);
    this.runs.set(parsed.run_id, parsed);
    if (!this.stepsByRun.has(parsed.run_id)) {
      this.stepsByRun.set(parsed.run_id, []);
    }
  }

  async updateRun(run: RunRecord): Promise<void> {
    const parsed = RunRecordSchema.parse(run);
    this.runs.set(parsed.run_id, parsed);
  }

  async appendTraceStep(step: TraceStepRecord): Promise<void> {
    const parsed = TraceStepRecordSchema.parse(step);
    const list = this.stepsByRun.get(parsed.run_id) ?? [];
    list.push(parsed);
    this.stepsByRun.set(parsed.run_id, list);
  }

  async getRun(
    runId: string,
  ): Promise<{ run: RunRecord; steps: TraceStepRecord[] } | null> {
    const run = this.runs.get(runId);
    if (!run) {
      return null;
    }
    const proposals = Array.from(this.proposals.values()).filter(
      (p) => p.run_id === runId,
    );
    return {
      run: { ...run, proposals },
      steps: [...(this.stepsByRun.get(runId) ?? [])],
    };
  }

  async listRuns(limit = 50): Promise<RunRecord[]> {
    return Array.from(this.runs.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((run) => ({
        ...run,
        proposals: Array.from(this.proposals.values()).filter(
          (p) => p.run_id === run.run_id,
        ),
      }));
  }

  async saveProposal(
    proposal: PatchProposalRecord,
  ): Promise<PatchProposalRecord> {
    const validated = PatchProposalRecordSchema.parse(proposal);
    this.proposals.set(validated.proposal_id, validated);
    return validated;
  }

  async getProposal(proposalId: string): Promise<PatchProposalRecord | null> {
    return this.proposals.get(proposalId) ?? null;
  }

  async listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]> {
    const all = Array.from(this.proposals.values()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    return status ? all.filter((p) => p.status === status) : all;
  }

  async decideProposal(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: string,
    reason: string,
  ): Promise<PatchProposalRecord> {
    const existing = this.proposals.get(proposalId);
    if (!existing) {
      throw new Error(`Approval proposal not found: ${proposalId}`);
    }
    const updated = PatchProposalRecordSchema.parse({
      ...existing,
      status: decision,
      reviewer,
      decision_reason: reason,
      decided_at: new Date().toISOString(),
    });
    this.proposals.set(proposalId, updated);
    return updated;
  }

  async getMetrics(): Promise<MetricsSummary> {
    const allRuns = Array.from(this.runs.values());
    const totalRuns = allRuns.length;
    const localRuns = allRuns.filter(
      (r) => r.routing_tier === "ollama" && !r.escalated,
    ).length;
    const cloudRuns = totalRuns - localRuns;
    const latencies = allRuns
      .map((r) => r.total_latency_ms)
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);

    const totalCost = allRuns.reduce((s, r) => s + r.cost.actualCostUsd, 0);
    const baselineCost = allRuns.reduce(
      (s, r) => s + r.cost.baselineCloudCostUsd,
      0,
    );
    const savings = allRuns.reduce((s, r) => s + r.cost.savingsUsd, 0);
    const hallucinated = allRuns.reduce(
      (s, r) => s + r.hallucinated_citations_caught,
      0,
    );
    const pendingProposals = Array.from(this.proposals.values()).filter(
      (p) => p.status === "PENDING_APPROVAL",
    ).length;

    return MetricsSummarySchema.parse({
      total_runs: totalRuns,
      local_runs: localRuns,
      cloud_runs: cloudRuns,
      local_route_ratio:
        totalRuns > 0 ? Number((localRuns / totalRuns).toFixed(4)) : 0,
      total_cost_usd: Number(totalCost.toFixed(8)),
      estimated_cloud_baseline_cost_usd: Number(baselineCost.toFixed(8)),
      cost_savings_usd: Number(savings.toFixed(8)),
      p50_latency_ms: percentile(latencies, 50),
      p95_latency_ms: percentile(latencies, 95),
      pending_proposals: pendingProposals,
      hallucinated_citations_caught: hallucinated,
    });
  }
}

export class PostgresRunStore implements RunStore {
  private readonly pool: Pool;
  private readonly migrationSqlPath: string;

  constructor(pool: Pool, migrationSqlPath?: string) {
    this.pool = pool;
    this.migrationSqlPath =
      migrationSqlPath ??
      path.resolve(process.cwd(), "infra/postgres/002_api_tables.sql");
  }

  async migrate(): Promise<void> {
    const candidates = [
      this.migrationSqlPath,
      path.resolve(process.cwd(), "../../infra/postgres/002_api_tables.sql"),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new Error(
        `Migration file not found. Checked: ${candidates.join(", ")}`,
      );
    }
    const sql = fs.readFileSync(found, "utf8");
    await this.pool.query(sql);
  }

  async createRun(run: RunRecord): Promise<void> {
    const r = RunRecordSchema.parse(run);
    await this.pool.query(
      `INSERT INTO runs
        (run_id, artifact_kind, status, routing_tier, escalated, escalation_reason,
         redaction_report, retrieved_chunks, analysis_output, hallucinated_citations_caught,
         total_latency_ms, actual_cost_usd, baseline_cloud_cost_usd, savings_usd, error, created_at, completed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        r.run_id,
        r.artifact_kind,
        r.status,
        r.routing_tier,
        r.escalated,
        r.escalation_reason ?? null,
        JSON.stringify(r.redaction_report),
        JSON.stringify(r.retrieved_chunks),
        r.analysis_output ? JSON.stringify(r.analysis_output) : null,
        r.hallucinated_citations_caught,
        r.total_latency_ms ?? null,
        r.cost.actualCostUsd,
        r.cost.baselineCloudCostUsd,
        r.cost.savingsUsd,
        r.error ?? null,
        r.created_at,
        r.completed_at ?? null,
      ],
    );
  }

  async updateRun(run: RunRecord): Promise<void> {
    const r = RunRecordSchema.parse(run);
    await this.pool.query(
      `UPDATE runs SET
         status = $2,
         routing_tier = $3,
         escalated = $4,
         escalation_reason = $5,
         retrieved_chunks = $6::jsonb,
         analysis_output = $7::jsonb,
         hallucinated_citations_caught = $8,
         total_latency_ms = $9,
         actual_cost_usd = $10,
         baseline_cloud_cost_usd = $11,
         savings_usd = $12,
         error = $13,
         completed_at = $14
       WHERE run_id = $1`,
      [
        r.run_id,
        r.status,
        r.routing_tier,
        r.escalated,
        r.escalation_reason ?? null,
        JSON.stringify(r.retrieved_chunks),
        r.analysis_output ? JSON.stringify(r.analysis_output) : null,
        r.hallucinated_citations_caught,
        r.total_latency_ms ?? null,
        r.cost.actualCostUsd,
        r.cost.baselineCloudCostUsd,
        r.cost.savingsUsd,
        r.error ?? null,
        r.completed_at ?? null,
      ],
    );
  }

  async appendTraceStep(step: TraceStepRecord): Promise<void> {
    const s = TraceStepRecordSchema.parse(step);
    await this.pool.query(
      `INSERT INTO trace_steps
        (step_id, run_id, span_id, stage, event_type, task_type, provider, model,
         prompt_tokens, completion_tokens, latency_ms, escalated, escalation_reason,
         estimated_cost_usd, payload, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16)`,
      [
        s.step_id,
        s.run_id,
        s.span_id,
        s.stage,
        s.event_type,
        s.task_type ?? null,
        s.provider ?? null,
        s.model ?? null,
        s.prompt_tokens ?? null,
        s.completion_tokens ?? null,
        s.latency_ms ?? null,
        s.escalated,
        s.escalation_reason ?? null,
        s.estimated_cost_usd,
        JSON.stringify(s.payload),
        s.created_at,
      ],
    );
  }

  private mapRunRow(
    row: Record<string, unknown>,
    proposals: PatchProposalRecord[],
  ): RunRecord {
    return RunRecordSchema.parse({
      run_id: row.run_id,
      artifact_kind: row.artifact_kind,
      status: row.status,
      routing_tier: row.routing_tier,
      escalated: row.escalated,
      ...(row.escalation_reason ? { escalation_reason: row.escalation_reason } : {}),
      redaction_report: row.redaction_report,
      retrieved_chunks: row.retrieved_chunks ?? [],
      ...(row.analysis_output ? { analysis_output: row.analysis_output } : {}),
      proposals,
      hallucinated_citations_caught: Number(row.hallucinated_citations_caught ?? 0),
      ...(row.total_latency_ms !== null && row.total_latency_ms !== undefined
        ? { total_latency_ms: Number(row.total_latency_ms) }
        : {}),
      cost: {
        actualCostUsd: Number(row.actual_cost_usd ?? 0),
        baselineCloudCostUsd: Number(row.baseline_cloud_cost_usd ?? 0),
        savingsUsd: Number(row.savings_usd ?? 0),
      },
      ...(row.error ? { error: String(row.error) } : {}),
      created_at: new Date(String(row.created_at)).toISOString(),
      ...(row.completed_at
        ? { completed_at: new Date(String(row.completed_at)).toISOString() }
        : {}),
    });
  }

  async getRun(
    runId: string,
  ): Promise<{ run: RunRecord; steps: TraceStepRecord[] } | null> {
    const runRes = await this.pool.query(
      `SELECT * FROM runs WHERE run_id = $1`,
      [runId],
    );
    const row = runRes.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }

    const [stepsRes, proposalsRes] = await Promise.all([
      this.pool.query(
        `SELECT * FROM trace_steps WHERE run_id = $1 ORDER BY created_at ASC`,
        [runId],
      ),
      this.pool.query(
        `SELECT * FROM patch_proposals WHERE run_id = $1 ORDER BY created_at ASC`,
        [runId],
      ),
    ]);

    const proposals = proposalsRes.rows.map((p) => this.mapProposalRow(p));
    const steps = stepsRes.rows.map((s) =>
      TraceStepRecordSchema.parse({
        step_id: s.step_id,
        run_id: s.run_id,
        span_id: s.span_id,
        stage: s.stage,
        event_type: s.event_type,
        ...(s.task_type ? { task_type: s.task_type } : {}),
        ...(s.provider ? { provider: s.provider } : {}),
        ...(s.model ? { model: s.model } : {}),
        ...(s.prompt_tokens !== null ? { prompt_tokens: Number(s.prompt_tokens) } : {}),
        ...(s.completion_tokens !== null
          ? { completion_tokens: Number(s.completion_tokens) }
          : {}),
        ...(s.latency_ms !== null ? { latency_ms: Number(s.latency_ms) } : {}),
        escalated: Boolean(s.escalated),
        ...(s.escalation_reason
          ? { escalation_reason: s.escalation_reason }
          : {}),
        estimated_cost_usd: Number(s.estimated_cost_usd ?? 0),
        payload: s.payload ?? {},
        created_at: new Date(String(s.created_at)).toISOString(),
      }),
    );

    return {
      run: this.mapRunRow(row, proposals),
      steps,
    };
  }

  async listRuns(limit = 50): Promise<RunRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM runs ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    const proposalsRes = await this.pool.query(
      `SELECT * FROM patch_proposals ORDER BY created_at DESC`,
    );
    const proposalsByRun = new Map<string, PatchProposalRecord[]>();
    for (const row of proposalsRes.rows) {
      const mapped = this.mapProposalRow(row);
      if (mapped.run_id) {
        const list = proposalsByRun.get(mapped.run_id) ?? [];
        list.push(mapped);
        proposalsByRun.set(mapped.run_id, list);
      }
    }
    return res.rows.map((row) =>
      this.mapRunRow(row, proposalsByRun.get(String(row.run_id)) ?? []),
    );
  }

  private mapProposalRow(row: Record<string, unknown>): PatchProposalRecord {
    return PatchProposalRecordSchema.parse({
      proposal_id: row.proposal_id,
      ...(row.run_id ? { run_id: row.run_id } : {}),
      file_path: row.file_path,
      unified_diff: row.unified_diff,
      rationale: row.rationale,
      risk_level: row.risk_level,
      status: row.status,
      created_at: new Date(String(row.created_at)).toISOString(),
      ...(row.reviewer ? { reviewer: row.reviewer } : {}),
      ...(row.decision_reason ? { decision_reason: row.decision_reason } : {}),
      ...(row.decided_at
        ? { decided_at: new Date(String(row.decided_at)).toISOString() }
        : {}),
    });
  }

  async saveProposal(
    proposal: PatchProposalRecord,
  ): Promise<PatchProposalRecord> {
    const p = PatchProposalRecordSchema.parse(proposal);
    await this.pool.query(
      `INSERT INTO patch_proposals
        (proposal_id, run_id, file_path, unified_diff, rationale, risk_level, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (proposal_id) DO UPDATE SET
         status = EXCLUDED.status`,
      [
        p.proposal_id,
        p.run_id ?? null,
        p.file_path,
        p.unified_diff,
        p.rationale,
        p.risk_level,
        p.status,
        p.created_at,
      ],
    );
    return p;
  }

  async getProposal(proposalId: string): Promise<PatchProposalRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM patch_proposals WHERE proposal_id = $1`,
      [proposalId],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.mapProposalRow(row) : null;
  }

  async listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]> {
    const res = status
      ? await this.pool.query(
          `SELECT * FROM patch_proposals WHERE status = $1 ORDER BY created_at DESC`,
          [status],
        )
      : await this.pool.query(
          `SELECT * FROM patch_proposals ORDER BY created_at DESC`,
        );
    return res.rows.map((r) => this.mapProposalRow(r));
  }

  async decideProposal(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: string,
    reason: string,
  ): Promise<PatchProposalRecord> {
    const decidedAt = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE patch_proposals
       SET status = $2, reviewer = $3, decision_reason = $4, decided_at = $5
       WHERE proposal_id = $1
       RETURNING *`,
      [proposalId, decision, reviewer, reason, decidedAt],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Approval proposal not found: ${proposalId}`);
    }
    return this.mapProposalRow(row);
  }

  async getMetrics(): Promise<MetricsSummary> {
    const [runsRes, pendingRes] = await Promise.all([
      this.pool.query(
        `SELECT routing_tier, escalated, total_latency_ms, actual_cost_usd,
                baseline_cloud_cost_usd, savings_usd, hallucinated_citations_caught
         FROM runs`,
      ),
      this.pool.query(
        `SELECT count(*)::int AS cnt FROM patch_proposals WHERE status = 'PENDING_APPROVAL'`,
      ),
    ]);

    const rows = runsRes.rows as Array<Record<string, unknown>>;
    const totalRuns = rows.length;
    const localRuns = rows.filter(
      (r) => r.routing_tier === "ollama" && !r.escalated,
    ).length;
    const cloudRuns = totalRuns - localRuns;
    const latencies = rows
      .map((r) =>
        r.total_latency_ms !== null && r.total_latency_ms !== undefined
          ? Number(r.total_latency_ms)
          : null,
      )
      .filter((v): v is number => v !== null)
      .sort((a, b) => a - b);

    const totalCost = rows.reduce((s, r) => s + Number(r.actual_cost_usd ?? 0), 0);
    const baselineCost = rows.reduce(
      (s, r) => s + Number(r.baseline_cloud_cost_usd ?? 0),
      0,
    );
    const savings = rows.reduce((s, r) => s + Number(r.savings_usd ?? 0), 0);
    const hallucinated = rows.reduce(
      (s, r) => s + Number(r.hallucinated_citations_caught ?? 0),
      0,
    );
    const pendingProposals = Number(
      (pendingRes.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0,
    );

    return MetricsSummarySchema.parse({
      total_runs: totalRuns,
      local_runs: localRuns,
      cloud_runs: cloudRuns,
      local_route_ratio:
        totalRuns > 0 ? Number((localRuns / totalRuns).toFixed(4)) : 0,
      total_cost_usd: Number(totalCost.toFixed(8)),
      estimated_cloud_baseline_cost_usd: Number(baselineCost.toFixed(8)),
      cost_savings_usd: Number(savings.toFixed(8)),
      p50_latency_ms: percentile(latencies, 50),
      p95_latency_ms: percentile(latencies, 95),
      pending_proposals: pendingProposals,
      hallucinated_citations_caught: hallucinated,
    });
  }
}
