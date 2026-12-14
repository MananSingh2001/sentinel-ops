import type {
  ApprovalDecisionBody,
  ApprovalStatus,
  CreateRunRequest,
  MetricsSummary,
  PatchProposalRecord,
  RunDetailResponse,
  RunRecord,
} from "@sentinel-ops/shared";

export function getApiBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ??
    "http://localhost:4000"
  );
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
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

export async function checkApiHealth(): Promise<{ ok: boolean; service: string } | null> {
  try {
    return await apiFetch<{ ok: boolean; service: string }>("/health");
  } catch {
    return null;
  }
}

export async function createRun(
  payload: CreateRunRequest,
  options: { asyncStream?: boolean } = {},
): Promise<RunDetailResponse> {
  const path = options.asyncStream ? "/api/runs?async=true" : "/api/runs";
  return apiFetch<RunDetailResponse>(path, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getRunStreamUrl(runId: string): string {
  return `${getApiBaseUrl()}/api/runs/${encodeURIComponent(runId)}/stream`;
}

export async function listRuns(limit = 30): Promise<RunRecord[]> {
  const data = await apiFetch<{ runs: RunRecord[] }>(`/api/runs?limit=${limit}`);
  return data.runs;
}

export async function getRunDetail(runId: string): Promise<RunDetailResponse> {
  return apiFetch<RunDetailResponse>(`/api/runs/${encodeURIComponent(runId)}`);
}

export async function listProposals(
  status?: ApprovalStatus,
): Promise<PatchProposalRecord[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await apiFetch<{ proposals: PatchProposalRecord[] }>(
    `/api/proposals${query}`,
  );
  return data.proposals;
}

export async function approveProposal(
  proposalId: string,
  decision: ApprovalDecisionBody,
): Promise<PatchProposalRecord> {
  const data = await apiFetch<{ proposal: PatchProposalRecord }>(
    `/api/proposals/${encodeURIComponent(proposalId)}/approve`,
    {
      method: "POST",
      body: JSON.stringify(decision),
    },
  );
  return data.proposal;
}

export async function rejectProposal(
  proposalId: string,
  decision: ApprovalDecisionBody,
): Promise<PatchProposalRecord> {
  const data = await apiFetch<{ proposal: PatchProposalRecord }>(
    `/api/proposals/${encodeURIComponent(proposalId)}/reject`,
    {
      method: "POST",
      body: JSON.stringify(decision),
    },
  );
  return data.proposal;
}

export async function getMetrics(): Promise<MetricsSummary> {
  return apiFetch<MetricsSummary>("/api/metrics");
}
