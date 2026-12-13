import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PathSecurityError } from "../src/security/pathGuard.js";
import { createMcpRepoServer } from "../src/server.js";
import {
  FileApprovalStore,
  InMemoryApprovalStore,
} from "../src/store/approvalStore.js";
import {
  executeGetGitDiff,
  InvalidGitRefError,
} from "../src/tools/getGitDiff.js";
import { executeProposePatch } from "../src/tools/proposePatch.js";
import {
  executeReadFileLines,
  LineRangeLimitError,
  MAX_LINES_PER_READ,
} from "../src/tools/readFileLines.js";
import {
  executeRepoSearch,
  MAX_SEARCH_MATCHES,
} from "../src/tools/repoSearch.js";

describe("MCP Repo Server tools", () => {
  let tempDir: string;
  let repoRoot: string;
  let initialSha: string;
  let secondSha: string;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-tools-"));
    repoRoot = path.join(tempDir, "repo");
    fs.mkdirSync(path.join(repoRoot, "src"), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, "node_modules", "pkg"), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, "dist"), { recursive: true });

    // Secret and ignored files should never appear in repo_search
    fs.writeFileSync(path.join(repoRoot, ".env"), "SECRET_TOKEN=NEEDLE_SECRET\n");
    fs.writeFileSync(
      path.join(repoRoot, "node_modules", "pkg", "index.js"),
      "// NEEDLE_IGNORED_NM\n",
    );
    fs.writeFileSync(
      path.join(repoRoot, "dist", "bundle.js"),
      "// NEEDLE_IGNORED_DIST\n",
    );

    // 300-line file for line-cap tests
    const lines = Array.from({ length: 300 }, (_, i) => `const line_${i + 1} = ${i + 1};`);
    fs.writeFileSync(path.join(repoRoot, "src", "longFile.ts"), `${lines.join("\n")}\n`);

    // 60 matching lines for 50-match cap test
    const matchLines = Array.from({ length: 60 }, (_, i) => `// FINDME_${i + 1}`);
    fs.writeFileSync(
      path.join(repoRoot, "src", "manyMatches.ts"),
      `${matchLines.join("\n")}\n`,
    );

    // Real git repo with 2 commits for get_git_diff
    const targetFile = path.join(repoRoot, "src", "service.ts");
    fs.writeFileSync(targetFile, "export function greet() {\n  return 'v1';\n}\n");

    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Sentinel Test",
      GIT_AUTHOR_EMAIL: "test@sentinel-ops.local",
      GIT_COMMITTER_NAME: "Sentinel Test",
      GIT_COMMITTER_EMAIL: "test@sentinel-ops.local",
    };

    execFileSync("git", ["init"], { cwd: repoRoot, env: gitEnv });
    execFileSync("git", ["add", "src/service.ts"], { cwd: repoRoot, env: gitEnv });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: repoRoot, env: gitEnv });
    initialSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();

    fs.writeFileSync(targetFile, "export function greet() {\n  return 'v2';\n}\n");
    execFileSync("git", ["add", "src/service.ts"], { cwd: repoRoot, env: gitEnv });
    execFileSync("git", ["commit", "-m", "update greet"], { cwd: repoRoot, env: gitEnv });
    secondSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe("repo_search", () => {
    it("ignores node_modules, dist, and .env while capping at 50 matches", () => {
      const secretSearch = executeRepoSearch(repoRoot, { query: "NEEDLE_" });
      assert.equal(secretSearch.matches.length, 0);

      const cappedSearch = executeRepoSearch(repoRoot, {
        query: "FINDME_",
        path_filter: "src",
      });
      assert.equal(cappedSearch.matches.length, MAX_SEARCH_MATCHES);
      assert.equal(cappedSearch.truncated, true);
      assert.equal(cappedSearch.matches[0]?.file_path, "src/manyMatches.ts");
      assert.equal(cappedSearch.matches[0]?.line_number, 1);
    });
  });

  describe("read_file_lines", () => {
    it("returns 1-indexed numbered lines and enforces the 250-line hard cap", () => {
      const okRead = executeReadFileLines(repoRoot, {
        file_path: "src/longFile.ts",
        start_line: 10,
        end_line: 12,
      });
      assert.equal(okRead.lines.length, 3);
      assert.deepEqual(okRead.lines[0], {
        line_number: 10,
        text: "const line_10 = 10;",
      });

      const maxRead = executeReadFileLines(repoRoot, {
        file_path: "src/longFile.ts",
        start_line: 1,
        end_line: MAX_LINES_PER_READ,
      });
      assert.equal(maxRead.lines.length, MAX_LINES_PER_READ);

      assert.throws(
        () =>
          executeReadFileLines(repoRoot, {
            file_path: "src/longFile.ts",
            start_line: 1,
            end_line: MAX_LINES_PER_READ + 1,
          }),
        (err: unknown) => err instanceof LineRangeLimitError,
      );
    });

    it("blocks reading .env or escaping REPO_ROOT", () => {
      assert.throws(
        () =>
          executeReadFileLines(repoRoot, {
            file_path: ".env",
            start_line: 1,
            end_line: 5,
          }),
        (err: unknown) =>
          err instanceof PathSecurityError && err.code === "SECRET_FILE_BLOCKED",
      );
    });
  });

  describe("get_git_diff", () => {
    it("rejects shell-injection and option-injection payloads", async () => {
      const maliciousRefs = [
        "HEAD; rm -rf /",
        "HEAD && whoami",
        "$(cat /etc/passwd)",
        "`id`",
        "--output=/tmp/pwn",
        "main..HEAD",
      ];
      for (const badRef of maliciousRefs) {
        await assert.rejects(
          () =>
            executeGetGitDiff(repoRoot, {
              base_ref: badRef,
              head_ref: "HEAD",
            }),
          (err: unknown) => err instanceof InvalidGitRefError,
        );
      }
    });

    it("returns structured diff for valid git refs", async () => {
      const result = await executeGetGitDiff(repoRoot, {
        base_ref: initialSha,
        head_ref: secondSha,
      });
      assert.deepEqual(result.files_changed, ["src/service.ts"]);
      assert.match(result.diff, /-  return 'v1';/);
      assert.match(result.diff, /\+  return 'v2';/);
      assert.equal(result.truncated, false);
    });
  });

  describe("propose_patch", () => {
    it("creates PENDING_APPROVAL record without modifying target file on disk", async () => {
      const targetPath = path.join(repoRoot, "src", "service.ts");
      const beforeContent = fs.readFileSync(targetPath, "utf8");
      const beforeMtime = fs.statSync(targetPath).mtimeMs;

      const store = new InMemoryApprovalStore();
      const proposal = await executeProposePatch(repoRoot, store, {
        file_path: "src/service.ts",
        unified_diff: "--- a/src/service.ts\n+++ b/src/service.ts\n@@ -1,3 +1,3 @@\n export function greet() {\n-  return 'v2';\n+  return 'v3';\n }\n",
        rationale: "Update greeting version to v3",
      });

      assert.equal(proposal.status, "PENDING_APPROVAL");
      assert.equal(proposal.file_path, "src/service.ts");
      assert.ok(proposal.proposal_id.length > 0);

      const afterContent = fs.readFileSync(targetPath, "utf8");
      const afterMtime = fs.statSync(targetPath).mtimeMs;
      assert.equal(afterContent, beforeContent);
      assert.equal(afterMtime, beforeMtime);

      const stored = await store.getProposal(proposal.proposal_id);
      assert.equal(stored?.status, "PENDING_APPROVAL");
    });

    it("supports FileApprovalStore persistence and decision transitions", async () => {
      const storePath = path.join(tempDir, "approvals.json");
      const fileStore = new FileApprovalStore(storePath);
      const proposal = await executeProposePatch(repoRoot, fileStore, {
        file_path: "src/service.ts",
        unified_diff: "@@ -1 +1 @@\n-a\n+b\n",
        rationale: "Test file store",
      });
      const approved = await fileStore.decideProposal(
        proposal.proposal_id,
        "APPROVED",
        "reviewer-1",
        "Looks safe",
      );
      assert.equal(approved.status, "APPROVED");
      const reloaded = await fileStore.getProposal(proposal.proposal_id);
      assert.equal(reloaded?.reviewer, "reviewer-1");
    });
  });

  describe("MCP Server protocol integration", () => {
    it("registers all 4 tools and serves calls over InMemoryTransport", async () => {
      const { server, approvalStore } = createMcpRepoServer({
        repoRoot,
        approvalStore: new InMemoryApprovalStore(),
      });
      const client = new Client({ name: "test-client", version: "1.0.0" });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();

      await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport),
      ]);

      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "get_git_diff",
        "propose_patch",
        "read_file_lines",
        "repo_search",
      ]);

      const readRes = await client.callTool({
        name: "read_file_lines",
        arguments: {
          file_path: "src/service.ts",
          start_line: 1,
          end_line: 3,
        },
      });
      assert.equal(readRes.isError, undefined);

      const traversalRes = await client.callTool({
        name: "read_file_lines",
        arguments: {
          file_path: "../../etc/passwd",
          start_line: 1,
          end_line: 5,
        },
      });
      assert.equal(traversalRes.isError, true);

      const patchRes = await client.callTool({
        name: "propose_patch",
        arguments: {
          file_path: "src/service.ts",
          unified_diff: "@@ -2 +2 @@\n-  return 'v2';\n+  return 'v3';\n",
          rationale: "Bump greet version",
        },
      });
      assert.equal(patchRes.isError, undefined);
      const pending = await approvalStore.listProposals("PENDING_APPROVAL");
      assert.equal(pending.length, 1);

      await client.close();
      await server.close();
    });
  });
});
