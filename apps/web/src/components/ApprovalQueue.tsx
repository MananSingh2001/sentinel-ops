"use client";

import Link from "next/link";
import { useState } from "react";
import type { PatchProposalRecord } from "@sentinel-ops/shared";
import { Check, FileDiff, ShieldAlert, X } from "lucide-react";
import { approveProposal, listProposals, rejectProposal } from "@/lib/api";

export function ApprovalQueue({
  initialProposals,
}: {
  initialProposals: PatchProposalRecord[];
}) {
  const [proposals, setProposals] = useState<PatchProposalRecord[]>(initialProposals);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDecision(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
  ) {
    setBusyId(proposalId);
    setError(null);
    // Optimistic update
    setProposals((prev) =>
      prev.map((p) =>
        p.proposal_id === proposalId ? { ...p, status: decision } : p,
      ),
    );

    try {
      const payload = {
        reviewer: "lead-engineer",
        reason:
          decision === "APPROVED"
            ? "Approved via SentinelOps Human Approval Queue"
            : "Rejected via SentinelOps Human Approval Queue",
      };
      if (decision === "APPROVED") {
        await approveProposal(proposalId, payload);
      } else {
        await rejectProposal(proposalId, payload);
      }
      const fresh = await listProposals();
      setProposals(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      const fresh = await listProposals().catch(() => initialProposals);
      setProposals(fresh);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Human Approval Queue
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Review <code className="font-mono text-amber-300">propose_patch</code>{" "}
          proposals created by the MCP repo server. No patch is ever written to
          disk automatically.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {proposals.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-[#080a0f] p-10 text-center text-sm text-zinc-400">
          No patch proposals queued yet. Run the{" "}
          <Link href="/workbench" className="text-sky-400 underline">
            PR Diff fixture
          </Link>{" "}
          to generate a <code className="font-mono text-orange-300">PENDING_APPROVAL</code> diff.
        </div>
      ) : (
        <div className="space-y-4">
          {proposals.map((proposal) => {
            const isPending = proposal.status === "PENDING_APPROVAL";
            const isBusy = busyId === proposal.proposal_id;

            return (
              <div
                key={proposal.proposal_id}
                className="rounded-xl border border-zinc-800 bg-[#080a0f] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileDiff className="h-4 w-4 text-sky-400" />
                      <span className="font-mono text-sm font-semibold text-white">
                        {proposal.file_path}
                      </span>
                      <ProposalStatusBadge status={proposal.status} />
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        risk: {proposal.risk_level}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">
                      {proposal.rationale}
                    </p>
                    {proposal.run_id && (
                      <Link
                        href={`/runs/${proposal.run_id}`}
                        className="inline-block font-mono text-[11px] text-sky-400 hover:underline"
                      >
                        View Run Trace ({proposal.run_id.slice(0, 8)}) &rarr;
                      </Link>
                    )}
                  </div>

                  {isPending ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleDecision(proposal.proposal_id, "APPROVED")
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-sky-300 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleDecision(proposal.proposal_id, "REJECTED")
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 font-mono text-xs text-slate-400">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>
                        {proposal.status}
                        {proposal.reviewer ? ` by ${proposal.reviewer}` : ""}
                      </span>
                    </div>
                  )}
                </div>

                {/* Syntax-colored unified diff viewer */}
                <div className="overflow-x-auto rounded-lg border border-slate-800 bg-[#070b12] p-3 font-mono text-xs leading-relaxed">
                  {proposal.unified_diff.split(/\r?\n/).map((line, idx) => {
                    let lineClass = "text-slate-300";
                    if (line.startsWith("+") && !line.startsWith("+++")) {
                      lineClass = "bg-emerald-500/15 text-emerald-300";
                    } else if (line.startsWith("-") && !line.startsWith("---")) {
                      lineClass = "bg-rose-500/15 text-rose-300";
                    } else if (line.startsWith("@@")) {
                      lineClass = "text-sky-300";
                    }
                    return (
                      <div key={idx} className={`whitespace-pre px-2 ${lineClass}`}>
                        {line || " "}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ProposalStatusBadge({
  status,
}: {
  status: PatchProposalRecord["status"];
}) {
  const styles: Record<PatchProposalRecord["status"], string> = {
    PENDING_APPROVAL: "border-amber-500/40 bg-amber-500/20 text-amber-300",
    APPROVED: "border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
    REJECTED: "border-rose-500/40 bg-rose-500/20 text-rose-300",
    EXPIRED: "border-slate-600 bg-slate-800 text-slate-300",
  };
  return (
    <span
      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${styles[status]}`}
    >
      {status}
    </span>
  );
}
