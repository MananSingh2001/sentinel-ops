import type {
  ApprovalDecisionBody,
  ApprovalStatus,
  CreateRunRequest,
  MetricsSummary,
  PatchProposalRecord,
  RunDetailResponse,
  RunRecord,
} from "@sentinel-ops/shared";
import {
  createDemoRun,
  decideDemoProposal,
  getDemoMetrics,
  getDemoRunDetail,
  listDemoProposals,
  listDemoRuns,
} from "./demoStore";

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") {
    const bound = process.env.API_URL?.trim();
    if (bound) {
      return bound.replace(/\/$/, "");
    }
  }
  const publicUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (publicUrl) {
    return publicUrl.replace(/\/$/, "");
  }
  return typeof window === "undefined" ? "http://localhost:4000" : "";
}

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (typeof window === "undefined") {
    const boundBase = process.env.API_URL?.trim();
    if (boundBase) {
      return new URL(normalizedPath, boundBase).toString();
    }
  }
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function isDemoModeForced(): boolean {
  return (
    process.env.NEXT_PUBLIC_DEMO_MODE === "true" ||
    process.env.DEMO_MODE === "true"
  );
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = resolveApiUrl(path);
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `API request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) {
        message = errBody.error;
      }
    } catch {
      // Keep default status message
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function checkApiHealth(): Promise<{
  ok: boolean;
  service: string;
  demoMode?: boolean;
}> {
  if (isDemoModeForced()) {
    return { ok: true, service: "sentinel-ops-demo", demoMode: true };
  }
  try {
    const res = await apiFetch<{ ok: boolean; service: string }>("/api/health");
    return { ...res, demoMode: false };
  } catch {
    return { ok: true, service: "sentinel-ops-demo-fallback", demoMode: true };
  }
}

export async function createRun(
  payload: CreateRunRequest,
  options: { asyncStream?: boolean } = {},
): Promise<RunDetailResponse> {
  if (isDemoModeForced()) {
    return createDemoRun(payload, Boolean(options.asyncStream));
  }
  const path = options.asyncStream ? "/api/runs?async=true" : "/api/runs";
  try {
    return await apiFetch<RunDetailResponse>(path, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch {
    return createDemoRun(payload, Boolean(options.asyncStream));
  }
}

export function getRunStreamUrl(runId: string): string {
  return resolveApiUrl(`/api/runs/${encodeURIComponent(runId)}/stream`);
}

export async function listRuns(limit = 30): Promise<RunRecord[]> {
  if (isDemoModeForced()) {
    return listDemoRuns(limit);
  }
  try {
    const data = await apiFetch<{ runs: RunRecord[] }>(`/api/runs?limit=${limit}`);
    return data.runs;
  } catch {
    return listDemoRuns(limit);
  }
}

export async function getRunDetail(runId: string): Promise<RunDetailResponse> {
  if (isDemoModeForced() || runId.startsWith("demo-")) {
    const found = getDemoRunDetail(runId);
    if (!found) {
      throw new Error(`Demo run not found: ${runId}`);
    }
    return found;
  }
  try {
    return await apiFetch<RunDetailResponse>(
      `/api/runs/${encodeURIComponent(runId)}`,
    );
  } catch {
    const fallback = getDemoRunDetail(runId);
    if (!fallback) {
      throw new Error(`Run not found: ${runId}`);
    }
    return fallback;
  }
}

export async function listProposals(
  status?: ApprovalStatus,
): Promise<PatchProposalRecord[]> {
  if (isDemoModeForced()) {
    return listDemoProposals(status);
  }
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  try {
    const data = await apiFetch<{ proposals: PatchProposalRecord[] }>(
      `/api/proposals${query}`,
    );
    return data.proposals;
  } catch {
    return listDemoProposals(status);
  }
}

export async function approveProposal(
  proposalId: string,
  decision: ApprovalDecisionBody,
): Promise<PatchProposalRecord> {
  if (isDemoModeForced() || proposalId.startsWith("demo-") || proposalId.startsWith("9f3c7d1a-")) {
    return decideDemoProposal(proposalId, "APPROVED", decision);
  }
  try {
    const data = await apiFetch<{ proposal: PatchProposalRecord }>(
      `/api/proposals/${encodeURIComponent(proposalId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify(decision),
      },
    );
    return data.proposal;
  } catch {
    return decideDemoProposal(proposalId, "APPROVED", decision);
  }
}

export async function rejectProposal(
  proposalId: string,
  decision: ApprovalDecisionBody,
): Promise<PatchProposalRecord> {
  if (isDemoModeForced() || proposalId.startsWith("demo-") || proposalId.startsWith("9f3c7d1a-")) {
    return decideDemoProposal(proposalId, "REJECTED", decision);
  }
  try {
    const data = await apiFetch<{ proposal: PatchProposalRecord }>(
      `/api/proposals/${encodeURIComponent(proposalId)}/reject`,
      {
        method: "POST",
        body: JSON.stringify(decision),
      },
    );
    return data.proposal;
  } catch {
    return decideDemoProposal(proposalId, "REJECTED", decision);
  }
}

export async function getMetrics(): Promise<MetricsSummary> {
  if (isDemoModeForced()) {
    return getDemoMetrics();
  }
  try {
    return await apiFetch<MetricsSummary>("/api/metrics");
  } catch {
    return getDemoMetrics();
  }
}
