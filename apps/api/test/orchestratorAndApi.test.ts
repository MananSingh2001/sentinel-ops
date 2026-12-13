import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { verifyFindingsCitations } from "../src/agent/citationVerifier.js";
import { SentinelOrchestrator } from "../src/agent/orchestrator.js";
import { InMemoryRunStore } from "../src/db/store.js";
import { GeminiClient } from "../src/llm/geminiClient.js";
import { OllamaClient } from "../src/llm/ollamaClient.js";
import { HybridRunbookRetriever } from "../src/rag/hybridRetriever.js";
import { ModelRouter } from "../src/router/modelRouter.js";
import { buildApiServer } from "../src/server.js";

describe("Citation verifier, bounded orchestrator & Fastify REST API", () => {
  let tempDir: string;
  let repoRoot: string;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-api-test-"));
    repoRoot = path.join(tempDir, "repo");
    fs.mkdirSync(path.join(repoRoot, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, "src", "auth.ts"),
      [
        "export function verifyToken(token?: string): boolean {",
        "  if (!token) return false;",
        "  return token.length > 10;",
        "}",
      ].join("\n"),
    );
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("strips hallucinated file paths and out-of-range lines while keeping valid citations", () => {
    const result = verifyFindingsCitations(repoRoot, {
      executiveSummary: "Found issue",
      abstainedDueToMissingContext: false,
      recommendedAction: "request_changes",
      overallConfidence: 0.9,
      findings: [
        {
          id: "f1",
          severity: "high",
          category: "security",
          title: "Weak token check",
          summary: "Token validation only checks length.",
          rootCause: "No signature verification.",
          suggestedFix: "Verify JWT signature.",
          confidence: 0.9,
          runbookCitations: [],
          codeCitations: [
            {
              filePath: "src/auth.ts",
              startLine: 1,
              endLine: 4,
              verified: false,
            },
            {
              filePath: "src/does-not-exist.ts",
              startLine: 1,
              endLine: 5,
              verified: false,
            },
            {
              filePath: "src/auth.ts",
              startLine: 10,
              endLine: 99,
              verified: false,
            },
          ],
        },
      ],
    });

    assert.equal(result.verifiedCitationsCount, 1);
    assert.equal(result.hallucinatedCitationsCaught, 2);
    assert.equal(result.sanitizedOutput.findings[0]?.codeCitations.length, 1);
    assert.equal(
      result.sanitizedOutput.findings[0]?.codeCitations[0]?.verified,
      true,
    );
  });

  it("executes full pipeline via Fastify API, strips hallucinated citations, and handles proposal approval", async () => {
    const store = new InMemoryRunStore();
    const retriever = new HybridRunbookRetriever();
    await retriever.ingestRunbook(
      "runbooks/auth.md",
      "# Auth Runbook\n## Token Validation\nAlways verify JWT signature in src/auth.ts.\n",
    );

    // Mock Ollama for query rewrite + diff classifier
    let ollamaCallIdx = 0;
    const ollama = new OllamaClient({
      fetchImpl: async () => {
        ollamaCallIdx += 1;
        if (ollamaCallIdx === 1) {
          return new Response(
            JSON.stringify({
              message: {
                role: "assistant",
                content: JSON.stringify({
                  semanticQuery: "Token validation in auth.ts",
                  keywordTerms: ["auth", "token", "jwt"],
                  confidence: 0.9,
                }),
              },
              prompt_eval_count: 60,
              eval_count: 20,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            message: {
              role: "assistant",
              content: JSON.stringify({
                primaryDomain: "security",
                complexity: "high",
                requiresCloudEscalation: true,
                suspectedIssueType: "weak_token_check",
                confidence: 0.89,
                keywords: ["auth", "token"],
              }),
            },
            prompt_eval_count: 80,
            eval_count: 25,
          }),
          { status: 200 },
        );
      },
    });

    // Mock Gemini agent loop: step 1 calls read_file_lines, step 2 calls propose_patch, step 3 returns final_report with 1 valid + 1 hallucinated citation
    let geminiStep = 0;
    const gemini = new GeminiClient({
      caller: async () => {
        geminiStep += 1;
        if (geminiStep === 1) {
          return {
            text: JSON.stringify({
              action: "call_tool",
              toolName: "read_file_lines",
              args: { file_path: "src/auth.ts", start_line: 1, end_line: 4 },
              reasoning: "Inspect verifyToken lines",
            }),
            promptTokens: 150,
            completionTokens: 30,
          };
        }
        if (geminiStep === 2) {
          return {
            text: JSON.stringify({
              action: "call_tool",
              toolName: "propose_patch",
              args: {
                file_path: "src/auth.ts",
                unified_diff: "--- a/src/auth.ts\n+++ b/src/auth.ts\n@@ -1,4 +1,4 @@\n",
                rationale: "Enforce cryptographic JWT verification",
              },
              reasoning: "Propose patch requiring human approval",
            }),
            promptTokens: 180,
            completionTokens: 40,
          };
        }
        return {
          text: JSON.stringify({
            action: "final_report",
            report: {
              executiveSummary: "Token verification lacks signature validation.",
              abstainedDueToMissingContext: false,
              recommendedAction: "propose_patch",
              overallConfidence: 0.93,
              findings: [
                {
                  id: "finding-1",
                  severity: "high",
                  category: "security",
                  title: "Missing JWT signature check",
                  summary: "verifyToken only checks string length.",
                  rootCause: "No signature verification.",
                  suggestedFix: "Verify JWT signature.",
                  confidence: 0.93,
                  runbookCitations: [],
                  codeCitations: [
                    {
                      filePath: "src/auth.ts",
                      startLine: 1,
                      endLine: 4,
                      verified: false,
                    },
                    {
                      filePath: "src/ghost-file.ts",
                      startLine: 1,
                      endLine: 10,
                      verified: false,
                    },
                  ],
                },
              ],
            },
          }),
          promptTokens: 210,
          completionTokens: 90,
        };
      },
    });

    const router = new ModelRouter({ ollama, gemini });
    const orchestrator = new SentinelOrchestrator({
      store,
      router,
      retriever,
      defaultRepoRoot: repoRoot,
    });
    const app = await buildApiServer({ store, orchestrator, retriever });

    const createRes = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: {
        artifact: {
          kind: "pr_diff",
          repo: "sentinel/demo",
          prNumber: 42,
          title: "Update auth helper (with leaked sk-ant-secret123456789012345)",
          author: "dev@example.com",
          baseSha: "abc1234",
          headSha: "def5678",
          files: [
            {
              path: "src/auth.ts",
              status: "modified",
              additions: 2,
              deletions: 1,
              patch: "+  return token.length > 10;",
            },
          ],
        },
      },
    });

    assert.equal(createRes.statusCode, 201);
    const body = createRes.json() as {
      run: {
        run_id: string;
        status: string;
        hallucinated_citations_caught: number;
        redaction_report: { redacted: boolean; totalMatches: number };
        proposals: Array<{ proposal_id: string; status: string }>;
        analysis_output: { findings: Array<{ codeCitations: unknown[] }> };
      };
      steps: Array<{ event_type: string }>;
    };

    assert.equal(body.run.status, "awaiting_approval");
    assert.equal(body.run.redaction_report.redacted, true);
    assert.ok(body.run.redaction_report.totalMatches >= 1);
    assert.equal(body.run.hallucinated_citations_caught, 1);
    assert.equal(body.run.analysis_output.findings[0]?.codeCitations.length, 1);
    assert.equal(body.run.proposals.length, 1);
    assert.equal(body.run.proposals[0]?.status, "PENDING_APPROVAL");

    const eventTypes = body.steps.map((s) => s.event_type);
    assert.ok(eventTypes.includes("secrets_redacted"));
    assert.ok(eventTypes.includes("retrieval_completed"));
    assert.ok(eventTypes.includes("tool_invoked"));
    assert.ok(eventTypes.includes("approval_requested"));
    assert.ok(eventTypes.includes("hallucinated_citation_caught"));

    const proposalId = body.run.proposals[0]!.proposal_id;
    const approveRes = await app.inject({
      method: "POST",
      url: `/api/proposals/${proposalId}/approve`,
      payload: { reviewer: "lead-eng", reason: "Verified fix" },
    });
    assert.equal(approveRes.statusCode, 200);
    assert.equal(approveRes.json().proposal.status, "APPROVED");

    const runsListRes = await app.inject({ method: "GET", url: "/api/runs" });
    assert.equal(runsListRes.statusCode, 200);
    assert.equal(runsListRes.json().runs.length, 1);

    const runDetailRes = await app.inject({
      method: "GET",
      url: `/api/runs/${body.run.run_id}`,
    });
    assert.equal(runDetailRes.statusCode, 200);

    const metricsRes = await app.inject({ method: "GET", url: "/api/metrics" });
    assert.equal(metricsRes.statusCode, 200);
    assert.equal(metricsRes.json().total_runs, 1);
    assert.equal(metricsRes.json().hallucinated_citations_caught, 1);
    assert.equal(metricsRes.json().pending_proposals, 0);

    await app.close();
  });
});
