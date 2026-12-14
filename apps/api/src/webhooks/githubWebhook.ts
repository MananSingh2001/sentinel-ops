import crypto from "node:crypto";
import type { CreateRunRequest } from "@sentinel-ops/shared";

export function verifyGitHubSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const expectedBuf = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const providedBuf = Buffer.from(signatureHeader, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

interface PullRequestWebhookPayload {
  action?: string;
  repository?: { full_name?: string };
  pull_request?: {
    number?: number;
    title?: string;
    body?: string | null;
    user?: { login?: string };
    base?: { sha?: string };
    head?: { sha?: string };
    diff_url?: string;
  };
}

interface WorkflowRunWebhookPayload {
  action?: string;
  repository?: { full_name?: string };
  workflow?: { name?: string };
  workflow_run?: {
    id?: number;
    name?: string;
    conclusion?: string | null;
    head_sha?: string;
    html_url?: string;
  };
}

export type WebhookParseResult =
  | { kind: "accepted"; request: CreateRunRequest; eventLabel: string }
  | { kind: "ignored"; reason: string };

export function mapGitHubWebhookToRunRequest(
  eventName: string | undefined,
  payload: unknown,
): WebhookParseResult {
  if (!eventName || typeof payload !== "object" || payload === null) {
    return { kind: "ignored", reason: "Missing GitHub event or payload" };
  }

  if (eventName === "pull_request") {
    const prPayload = payload as PullRequestWebhookPayload;
    if (
      prPayload.action !== "opened" &&
      prPayload.action !== "synchronize"
    ) {
      return {
        kind: "ignored",
        reason: `Ignored pull_request action: ${prPayload.action ?? "unknown"}`,
      };
    }

    const repo = prPayload.repository?.full_name ?? "github/unknown-repo";
    const pr = prPayload.pull_request;
    const prNumber = pr?.number ?? 1;
    const title = pr?.title ?? `PR #${prNumber}`;
    const bodyText = pr?.body ? `\nPR Description:\n${pr.body}` : "";

    return {
      kind: "accepted",
      eventLabel: `pull_request:${prPayload.action}`,
      request: {
        enableAgentTools: true,
        callerRole: "external_pr",
        artifact: {
          kind: "pr_diff",
          repo,
          prNumber,
          title,
          author: pr?.user?.login ?? "github-user",
          baseSha: (pr?.base?.sha ?? "0000000").slice(0, 12),
          headSha: (pr?.head?.sha ?? "1111111").slice(0, 12),
          files: [
            {
              path: "README.md",
              status: "modified",
              additions: 1,
              deletions: 0,
              patch: `@@ -1 +1 @@\n+Webhook PR #${prNumber}: ${title}${bodyText}`,
            },
          ],
        },
      },
    };
  }

  if (eventName === "workflow_run") {
    const wfPayload = payload as WorkflowRunWebhookPayload;
    const wf = wfPayload.workflow_run;
    if (
      wfPayload.action !== "completed" ||
      wf?.conclusion !== "failure"
    ) {
      return {
        kind: "ignored",
        reason: `Ignored workflow_run action=${wfPayload.action ?? "unknown"} conclusion=${wf?.conclusion ?? "unknown"}`,
      };
    }

    const repo = wfPayload.repository?.full_name ?? "github/unknown-repo";
    const workflowName = wf.name ?? wfPayload.workflow?.name ?? "ci";
    return {
      kind: "accepted",
      eventLabel: "workflow_run:failure",
      request: {
        enableAgentTools: true,
        callerRole: "developer",
        artifact: {
          kind: "ci_log",
          repo,
          workflowName,
          jobName: workflowName,
          runId: String(wf.id ?? Date.now()),
          commitSha: (wf.head_sha ?? "0000000").slice(0, 12),
          exitCode: 1,
          rawLog: `GitHub Actions workflow "${workflowName}" failed in ${repo} (run ${wf.id ?? "unknown"}, ${wf.html_url ?? ""}).`,
        },
      },
    };
  }

  return { kind: "ignored", reason: `Unsupported event: ${eventName}` };
}

export class WebhookDeliveryDeduplicator {
  private readonly seen = new Set<string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  has(deliveryId: string): boolean {
    return this.seen.has(deliveryId);
  }

  record(deliveryId: string): void {
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.values().next().value;
      if (oldest) {
        this.seen.delete(oldest);
      }
    }
    this.seen.add(deliveryId);
  }
}
