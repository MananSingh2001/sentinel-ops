import crypto from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  FileApprovalStore,
  createMcpRepoServer,
  resolveSafeRepoRoot,
  type ApprovalStore,
} from "@sentinel-ops/mcp-repo-server";
import {
  FixHandoffBundleSchema,
  type ApprovalStatus,
  type FixHandoffBundle,
  type PatchProposalRecord,
  type ScanFinding,
} from "@sentinel-ops/shared";
import {
  generatePatchSuggestionWithFallback,
  type LocalModelConfig,
} from "./localModelClient.js";
import {
  applyUnifiedDiffSafely,
  type AppliedPatchResult,
} from "./patchApplier.js";

export interface SlimLocalFixerOptions {
  repoRoot: string;
  storePath?: string;
  approvalStore?: ApprovalStore;
  modelConfig?: Partial<LocalModelConfig>;
  fetchImpl?: typeof fetch;
}

export interface ImportedFindingReport {
  findingId: string;
  filePath: string;
  status: "proposal_queued" | "inspected_no_patch" | "blocked_or_missing";
  provider?: "ollama" | "gemini" | "unavailable";
  proposalId?: string;
  message: string;
}

export interface BundleImportResult {
  repoRoot: string;
  sourceRepo: FixHandoffBundle["sourceRepo"];
  totalFindings: number;
  proposalsQueued: number;
  reports: ImportedFindingReport[];
}

export class SlimLocalFixer {
  readonly repoRoot: string;
  readonly approvalStore: ApprovalStore;
  readonly modelConfig: LocalModelConfig;
  private readonly fetchImpl: typeof fetch;
  private lastBundle: FixHandoffBundle | null = null;

  constructor(options: SlimLocalFixerOptions) {
    this.repoRoot = resolveSafeRepoRoot(options.repoRoot);
    this.approvalStore =
      options.approvalStore ??
      new FileApprovalStore(
        options.storePath ??
          process.env.LOCAL_FIXER_STORE ??
          "./.sentinel-approvals.json",
      );
    const resolvedGeminiKey =
      options.modelConfig?.geminiApiKey ?? process.env.GEMINI_API_KEY;
    this.modelConfig = {
      ollamaBaseUrl:
        options.modelConfig?.ollamaBaseUrl ??
        process.env.OLLAMA_BASE_URL ??
        "http://localhost:11434",
      ollamaModel:
        options.modelConfig?.ollamaModel ??
        process.env.OLLAMA_MODEL ??
        "llama3.2:3b",
      numCtx: Math.min(
        options.modelConfig?.numCtx ??
          Number(process.env.OLLAMA_NUM_CTX ?? "4096"),
        4096,
      ),
      ...(resolvedGeminiKey ? { geminiApiKey: resolvedGeminiKey } : {}),
    };
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getLastImportedBundle(): FixHandoffBundle | null {
    return this.lastBundle;
  }

  async listProposals(status?: ApprovalStatus): Promise<PatchProposalRecord[]> {
    return this.approvalStore.listProposals(status);
  }

  async importHandoffBundle(
    rawBundle: unknown,
    opts: { maxFindings?: number; useLlm?: boolean } = {},
  ): Promise<BundleImportResult> {
    const bundle = FixHandoffBundleSchema.parse(rawBundle);
    this.lastBundle = bundle;

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const { server } = createMcpRepoServer({
      repoRoot: this.repoRoot,
      approvalStore: this.approvalStore,
      runId: crypto.randomUUID(),
    });
    const client = new Client({
      name: "sentinel-ops-local-fixer",
      version: "1.0.0",
    });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const reports: ImportedFindingReport[] = [];
    let proposalsQueued = 0;

    try {
      const targetFindings = bundle.findings.slice(0, opts.maxFindings ?? 10);

      for (const finding of targetFindings) {
        const numericHint =
          typeof finding.lineHint === "number"
            ? finding.lineHint
            : typeof finding.lineHint === "string"
              ? Number.parseInt(finding.lineHint, 10) || 1
              : 1;
        const startLine = Math.max(1, numericHint - 15);
        const endLine = startLine + 49;

        const readResult = await client.callTool({
          name: "read_file_lines",
          arguments: {
            file_path: finding.filePath,
            start_line: startLine,
            end_line: endLine,
          },
        });

        const readText = this.extractToolText(readResult);
        if (readResult.isError) {
          reports.push({
            findingId: finding.id,
            filePath: finding.filePath,
            status: "blocked_or_missing",
            message: readText,
          });
          continue;
        }

        const parsedSlice = JSON.parse(readText) as {
          total_lines: number;
          lines: Array<{ line_number: number; text: string }>;
        };

        const numberedSlice = parsedSlice.lines
          .map((l) => `${l.line_number}: ${l.text}`)
          .join("\n");

        if (opts.useLlm === false) {
          reports.push({
            findingId: finding.id,
            filePath: finding.filePath,
            status: "inspected_no_patch",
            provider: "unavailable",
            message: `Inspected ${parsedSlice.lines.length} local lines (LLM disabled).`,
          });
          continue;
        }

        const modelOutcome = await generatePatchSuggestionWithFallback(
          finding,
          numberedSlice,
          this.modelConfig,
          this.fetchImpl,
        );

        if (!modelOutcome.suggestion) {
          reports.push({
            findingId: finding.id,
            filePath: finding.filePath,
            status: "inspected_no_patch",
            provider: modelOutcome.provider,
            message: `Inspected ${finding.filePath}; no patch proposed (Ollama/Gemini unreachable or returned non-diff output).`,
          });
          continue;
        }

        // Deterministic line-citation check before queuing patch
        const validCitations = modelOutcome.suggestion.cited_lines.filter(
          (line) => line >= 1 && line <= parsedSlice.total_lines,
        );

        const rationale = [
          `[${finding.id}] ${finding.title}`,
          modelOutcome.suggestion.rationale,
          validCitations.length > 0
            ? `Verified lines: ${validCitations.join(", ")}`
            : `Source range inspected: ${startLine}-${endLine}`,
        ].join(" — ");

        const proposeResult = await client.callTool({
          name: "propose_patch",
          arguments: {
            file_path: finding.filePath,
            unified_diff: modelOutcome.suggestion.unified_diff,
            rationale,
          },
        });

        const proposeText = this.extractToolText(proposeResult);
        if (proposeResult.isError) {
          reports.push({
            findingId: finding.id,
            filePath: finding.filePath,
            status: "blocked_or_missing",
            provider: modelOutcome.provider,
            message: proposeText,
          });
          continue;
        }

        const proposalPayload = JSON.parse(proposeText) as {
          proposal_id: string;
          status: string;
        };
        proposalsQueued += 1;
        reports.push({
          findingId: finding.id,
          filePath: finding.filePath,
          status: "proposal_queued",
          provider: modelOutcome.provider,
          proposalId: proposalPayload.proposal_id,
          message: `Staged PENDING_APPROVAL proposal ${proposalPayload.proposal_id} via ${modelOutcome.provider}.`,
        });
      }
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }

    return {
      repoRoot: this.repoRoot,
      sourceRepo: bundle.sourceRepo,
      totalFindings: bundle.findings.length,
      proposalsQueued,
      reports,
    };
  }

  /**
   * Explicitly stages a patch proposal through the MCP server (for tests or manual fixes).
   * Never writes to disk until approveProposal() is called.
   */
  async stageManualPatch(input: {
    filePath: string;
    unifiedDiff: string;
    rationale: string;
  }): Promise<PatchProposalRecord> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const { server } = createMcpRepoServer({
      repoRoot: this.repoRoot,
      approvalStore: this.approvalStore,
      runId: crypto.randomUUID(),
    });
    const client = new Client({
      name: "sentinel-ops-local-fixer-manual",
      version: "1.0.0",
    });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const result = await client.callTool({
        name: "propose_patch",
        arguments: {
          file_path: input.filePath,
          unified_diff: input.unifiedDiff,
          rationale: input.rationale,
        },
      });
      const text = this.extractToolText(result);
      if (result.isError) {
        throw new Error(text);
      }
      const created = JSON.parse(text) as { proposal_id: string };
      const stored = await this.approvalStore.getProposal(created.proposal_id);
      if (!stored) {
        throw new Error("Proposal was not saved to ApprovalStore.");
      }
      return stored;
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  }

  async approveProposal(
    proposalId: string,
    reviewer = "local-operator",
    reason = "Approved after manual diff review",
  ): Promise<{ proposal: PatchProposalRecord; applied: AppliedPatchResult }> {
    const existing = await this.approvalStore.getProposal(proposalId);
    if (!existing) {
      throw new Error(`Proposal not found: ${proposalId}`);
    }
    if (existing.status !== "PENDING_APPROVAL") {
      throw new Error(
        `Proposal ${proposalId} is already ${existing.status}; cannot re-apply.`,
      );
    }

    const applied = applyUnifiedDiffSafely(
      this.repoRoot,
      existing.file_path,
      existing.unified_diff,
    );

    const proposal = await this.approvalStore.decideProposal(
      proposalId,
      "APPROVED",
      reviewer,
      reason,
    );

    return { proposal, applied };
  }

  async rejectProposal(
    proposalId: string,
    reviewer = "local-operator",
    reason = "Rejected after manual diff review",
  ): Promise<PatchProposalRecord> {
    const existing = await this.approvalStore.getProposal(proposalId);
    if (!existing) {
      throw new Error(`Proposal not found: ${proposalId}`);
    }
    return this.approvalStore.decideProposal(
      proposalId,
      "REJECTED",
      reviewer,
      reason,
    );
  }

  private extractToolText(result: unknown): string {
    if (
      typeof result !== "object" ||
      result === null ||
      !("content" in result) ||
      !Array.isArray(result.content)
    ) {
      return "";
    }
    return result.content
      .filter(
        (item): item is { type: "text"; text: string } =>
          typeof item === "object" &&
          item !== null &&
          (item as { type?: string }).type === "text" &&
          typeof (item as { text?: unknown }).text === "string",
      )
      .map((item) => item.text)
      .join("\n");
  }
}

export type { ScanFinding };
