import type { PatchProposalRecord } from "@sentinel-ops/shared";
import { ApprovalQueue } from "@/components/ApprovalQueue";
import { listProposals } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  let initialProposals: PatchProposalRecord[] = [];
  try {
    initialProposals = await listProposals();
  } catch {
    initialProposals = [];
  }

  return <ApprovalQueue initialProposals={initialProposals} />;
}
