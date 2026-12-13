import crypto from "node:crypto";
import {
  PatchProposalRecordSchema,
  ProposePatchArgsSchema,
  type ApprovalRiskLevel,
  type PatchProposalRecord,
  type ProposePatchArgs,
} from "@sentinel-ops/shared";
import { resolveSafePath } from "../security/pathGuard.js";
import type { ApprovalStore } from "../store/approvalStore.js";

function inferRiskLevel(relativePath: string, unifiedDiff: string): ApprovalRiskLevel {
  const lower = relativePath.toLowerCase();
  if (
    lower.includes("auth") ||
    lower.includes("security") ||
    lower.includes("crypto") ||
    lower.includes(".github/workflows") ||
    lower.includes("infra/")
  ) {
    return "high";
  }
  const lineCount = unifiedDiff.split(/\r?\n/).length;
  if (lineCount > 80) {
    return "high";
  }
  return "medium";
}

export async function executeProposePatch(
  repoRoot: string,
  approvalStore: ApprovalStore,
  rawArgs: ProposePatchArgs,
  options: { runId?: string } = {},
): Promise<PatchProposalRecord> {
  const args = ProposePatchArgsSchema.parse(rawArgs);

  // Validate target file exists inside REPO_ROOT without ever mutating it on disk.
  const safe = resolveSafePath(repoRoot, args.file_path, {
    mustExist: true,
    allowDirectory: false,
  });

  const proposal = PatchProposalRecordSchema.parse({
    proposal_id: crypto.randomUUID(),
    ...(options.runId ? { run_id: options.runId } : {}),
    file_path: safe.relativePath,
    unified_diff: args.unified_diff,
    rationale: args.rationale,
    risk_level: inferRiskLevel(safe.relativePath, args.unified_diff),
    status: "PENDING_APPROVAL",
    created_at: new Date().toISOString(),
  });

  return approvalStore.saveProposal(proposal);
}
