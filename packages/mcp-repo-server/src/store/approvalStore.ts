import fs from "node:fs";
import path from "node:path";
import {
  PatchProposalRecordSchema,
  type ApprovalStatus,
  type PatchProposalRecord,
} from "@sentinel-ops/shared";

export interface ApprovalStore {
  saveProposal(proposal: PatchProposalRecord): Promise<PatchProposalRecord>;
  getProposal(proposalId: string): Promise<PatchProposalRecord | null>;
  listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]>;
  decideProposal(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: string,
    reason: string,
  ): Promise<PatchProposalRecord>;
}

export class InMemoryApprovalStore implements ApprovalStore {
  private readonly records = new Map<string, PatchProposalRecord>();

  async saveProposal(
    proposal: PatchProposalRecord,
  ): Promise<PatchProposalRecord> {
    const validated = PatchProposalRecordSchema.parse(proposal);
    this.records.set(validated.proposal_id, validated);
    return validated;
  }

  async getProposal(proposalId: string): Promise<PatchProposalRecord | null> {
    return this.records.get(proposalId) ?? null;
  }

  async listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]> {
    const all = Array.from(this.records.values());
    if (!status) {
      return all;
    }
    return all.filter((item) => item.status === status);
  }

  async decideProposal(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: string,
    reason: string,
  ): Promise<PatchProposalRecord> {
    const existing = this.records.get(proposalId);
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
    this.records.set(proposalId, updated);
    return updated;
  }
}

export class FileApprovalStore implements ApprovalStore {
  private readonly storePath: string;

  constructor(storePath: string) {
    this.storePath = path.resolve(storePath);
  }

  private readAll(): PatchProposalRecord[] {
    if (!fs.existsSync(this.storePath)) {
      return [];
    }
    const raw = fs.readFileSync(this.storePath, "utf8");
    if (raw.trim().length === 0) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return PatchProposalRecordSchema.array().parse(parsed);
  }

  private writeAll(records: PatchProposalRecord[]): void {
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.storePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tempPath, JSON.stringify(records, null, 2), "utf8");
    fs.renameSync(tempPath, this.storePath);
  }

  async saveProposal(
    proposal: PatchProposalRecord,
  ): Promise<PatchProposalRecord> {
    const validated = PatchProposalRecordSchema.parse(proposal);
    const records = this.readAll();
    const index = records.findIndex(
      (item) => item.proposal_id === validated.proposal_id,
    );
    if (index >= 0) {
      records[index] = validated;
    } else {
      records.push(validated);
    }
    this.writeAll(records);
    return validated;
  }

  async getProposal(proposalId: string): Promise<PatchProposalRecord | null> {
    const records = this.readAll();
    return records.find((item) => item.proposal_id === proposalId) ?? null;
  }

  async listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]> {
    const records = this.readAll();
    if (!status) {
      return records;
    }
    return records.filter((item) => item.status === status);
  }

  async decideProposal(
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: string,
    reason: string,
  ): Promise<PatchProposalRecord> {
    const records = this.readAll();
    const index = records.findIndex((item) => item.proposal_id === proposalId);
    const existing = index >= 0 ? records[index] : undefined;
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
    records[index] = updated;
    this.writeAll(records);
    return updated;
  }
}

export function createDefaultApprovalStore(): ApprovalStore {
  const storePath = process.env.SENTINEL_APPROVAL_STORE_PATH;
  if (storePath && storePath.trim().length > 0) {
    return new FileApprovalStore(storePath);
  }
  return new InMemoryApprovalStore();
}
