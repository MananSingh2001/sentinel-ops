import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PathSecurityError } from "@sentinel-ops/mcp-repo-server";
import { FixHandoffBundleSchema } from "@sentinel-ops/shared";
import { SlimLocalFixer } from "../src/runner.js";

const tempDirs: string[] = [];

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-local-fixer-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "src", "users.ts"),
    [
      "export function findUser(db: any, userId: string) {",
      "  return db.query(`SELECT * FROM users WHERE id = ${userId}`);",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  fs.writeFileSync(path.join(dir, ".env"), "SECRET_TOKEN=super-secret-value\n", "utf8");
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SlimLocalFixer (Milestones D & E)", () => {
  it("enforces slim package boundary (excludes evals, personal keys, and .env secrets)", () => {
    const pkgRoot = path.resolve(import.meta.dirname, "..", "..");
    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };

    assert.equal(pkgJson.dependencies["@sentinel-ops/api"], undefined);
    assert.equal(fs.existsSync(path.join(pkgRoot, ".env")), false);
    assert.equal(fs.existsSync(path.join(pkgRoot, "evals")), false);
  });

  it("blocks path-traversal and .env access when importing a malicious handoff bundle", async () => {
    const repoRoot = createTempRepo();
    const storePath = path.join(repoRoot, ".sentinel-test-approvals.json");
    const fixer = new SlimLocalFixer({ repoRoot, storePath });

    const bundle = FixHandoffBundleSchema.parse({
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      sourceRepo: {
        owner: "octo",
        repo: "demo",
        ref: "main",
        url: "https://github.com/octo/demo",
      },
      scanLimits: {
        filesScanned: 2,
        filesSkipped: 0,
        totalBytesScanned: 100,
        truncated: false,
      },
      redactionSummary: {
        secretsRedacted: 0,
        redactedCategories: [],
        promptInjectionSignals: [],
      },
      findings: [
        {
          id: "FIND-TRAVERSAL",
          severity: "high",
          category: "security",
          title: "Attempt traversal outside REPO_ROOT",
          filePath: "../../etc/passwd",
          lineHint: 1,
          evidence: "Malicious handoff entry",
          recommendedLocalAction: "Must be blocked by MCP pathGuard",
        },
        {
          id: "FIND-ENV",
          severity: "high",
          category: "security",
          title: "Attempt reading .env secret",
          filePath: ".env",
          lineHint: 1,
          evidence: "Malicious handoff entry",
          recommendedLocalAction: "Must be blocked by MCP pathGuard",
        },
      ],
      localSetup: {
        requiredEnvVars: ["REPO_ROOT", "OLLAMA_BASE_URL", "OLLAMA_MODEL"],
        suggestedModel: "llama3.2:3b",
        commands: ["pnpm --filter @sentinel-ops/local-fixer run serve"],
      },
    });

    const result = await fixer.importHandoffBundle(bundle, { useLlm: false });
    assert.equal(result.proposalsQueued, 0);
    assert.equal(result.reports[0]?.status, "blocked_or_missing");
    assert.equal(result.reports[1]?.status, "blocked_or_missing");
  });

  it("stages PENDING_APPROVAL via Ollama without writing disk, leaves file untouched on Reject, and applies cleanly on Approve", async () => {
    const repoRoot = createTempRepo();
    const storePath = path.join(repoRoot, ".sentinel-test-approvals.json");
    const targetFile = path.join(repoRoot, "src", "users.ts");
    const originalContent = fs.readFileSync(targetFile, "utf8");

    const parameterizedDiff = [
      "--- a/src/users.ts",
      "+++ b/src/users.ts",
      "@@ -1,3 +1,3 @@",
      " export function findUser(db: any, userId: string) {",
      "-  return db.query(`SELECT * FROM users WHERE id = ${userId}`);",
      "+  return db.query(\"SELECT * FROM users WHERE id = $1\", [userId]);",
      " }",
    ].join("\n");

    const mockOllamaFetch: typeof fetch = async (input) => {
      assert.equal(String(input), "http://localhost:11434/api/chat");
      return new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              rationale: "Use parameterized $1 query placeholder to prevent SQL injection.",
              unified_diff: parameterizedDiff,
              cited_lines: [2],
            }),
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const fixer = new SlimLocalFixer({
      repoRoot,
      storePath,
      fetchImpl: mockOllamaFetch,
    });

    const bundle = FixHandoffBundleSchema.parse({
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      sourceRepo: {
        owner: "octo",
        repo: "demo",
        ref: "main",
        url: "https://github.com/octo/demo",
      },
      scanLimits: {
        filesScanned: 1,
        filesSkipped: 0,
        totalBytesScanned: 120,
        truncated: false,
      },
      redactionSummary: {
        secretsRedacted: 0,
        redactedCategories: [],
        promptInjectionSignals: [],
      },
      findings: [
        {
          id: "FIND-001",
          severity: "high",
          category: "security",
          title: "Potential SQL string interpolation in src/users.ts",
          filePath: "src/users.ts",
          lineHint: 2,
          evidence: "Template literal interpolation inside db.query",
          recommendedLocalAction: "Use parameterized query placeholder $1",
        },
      ],
      localSetup: {
        requiredEnvVars: ["REPO_ROOT", "OLLAMA_BASE_URL", "OLLAMA_MODEL"],
        suggestedModel: "llama3.2:3b",
        commands: ["pnpm --filter @sentinel-ops/local-fixer run serve"],
      },
    });

    // 1. Import handoff -> must stage PENDING_APPROVAL and NEVER modify file yet
    const importOut = await fixer.importHandoffBundle(bundle);
    assert.equal(importOut.proposalsQueued, 1, JSON.stringify(importOut.reports));
    const proposalId = importOut.reports[0]!.proposalId!;
    assert.equal(fs.readFileSync(targetFile, "utf8"), originalContent);

    // 2. Stage a second manual proposal and REJECT it -> file must remain untouched
    const rejectedManual = await fixer.stageManualPatch({
      filePath: "src/users.ts",
      unifiedDiff: parameterizedDiff,
      rationale: "Duplicate fix candidate to test rejection gate",
    });
    const rejectedRecord = await fixer.rejectProposal(
      rejectedManual.proposal_id,
      "reviewer",
      "Duplicate proposal",
    );
    assert.equal(rejectedRecord.status, "REJECTED");
    assert.equal(fs.readFileSync(targetFile, "utf8"), originalContent);

    // 3. APPROVE the first proposal -> updates target file cleanly on disk
    const approvedOut = await fixer.approveProposal(proposalId, "reviewer", "Verified parameterized query");
    assert.equal(approvedOut.proposal.status, "APPROVED");
    assert.equal(approvedOut.applied.hunksApplied, 1);

    const updatedContent = fs.readFileSync(targetFile, "utf8");
    assert.equal(
      updatedContent.includes('db.query("SELECT * FROM users WHERE id = $1", [userId])'),
      true,
    );
    assert.equal(updatedContent.includes("${userId}"), false);

    // 4. Direct path-escape protection when applying diffs manually
    const rogue = await fixer.stageManualPatch({
      filePath: "src/users.ts",
      unifiedDiff: parameterizedDiff,
      rationale: "Valid proposal id test",
    });
    assert.ok(rogue.proposal_id);
    await assert.rejects(
      () => fixer.approveProposal("non-existent-id"),
      /Proposal not found/,
    );
    await assert.rejects(
      () =>
        fixer.stageManualPatch({
          filePath: "../outside.ts",
          unifiedDiff: parameterizedDiff,
          rationale: "Should fail path guard",
        }),
      (err: unknown) =>
        err instanceof Error && err.message.includes("PATH_TRAVERSAL") ||
        err instanceof PathSecurityError,
    );
  });
});
