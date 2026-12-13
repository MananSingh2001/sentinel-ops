import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PathSecurityError } from "./security/pathGuard.js";
import {
  createDefaultApprovalStore,
  type ApprovalStore,
} from "./store/approvalStore.js";
import { executeRepoSearch } from "./tools/repoSearch.js";
import {
  executeReadFileLines,
  LineRangeLimitError,
} from "./tools/readFileLines.js";
import { executeGetGitDiff, InvalidGitRefError } from "./tools/getGitDiff.js";
import { executeProposePatch } from "./tools/proposePatch.js";

export interface McpRepoServerOptions {
  repoRoot: string;
  approvalStore?: ApprovalStore;
  runId?: string;
}

function formatToolError(err: unknown) {
  if (err instanceof PathSecurityError) {
    return {
      isError: true as const,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: err.name,
            code: err.code,
            requestedPath: err.requestedPath,
            message: err.message,
          }),
        },
      ],
    };
  }
  if (err instanceof LineRangeLimitError || err instanceof InvalidGitRefError) {
    return {
      isError: true as const,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: err.name,
            message: err.message,
          }),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          error: "ToolExecutionError",
          message,
        }),
      },
    ],
  };
}

export function createMcpRepoServer(options: McpRepoServerOptions): {
  server: McpServer;
  approvalStore: ApprovalStore;
} {
  const approvalStore = options.approvalStore ?? createDefaultApprovalStore();
  const server = new McpServer({
    name: "sentinel-ops-mcp-repo-server",
    version: "0.1.0",
  });

  server.registerTool(
    "repo_search",
    {
      title: "Search Repository",
      description:
        "Bounded text/regex search within REPO_ROOT (ignores node_modules, .git, dist; capped at 50 matches).",
      inputSchema: {
        query: z.string().min(1).describe("Text or regex pattern to search for"),
        path_filter: z
          .string()
          .min(1)
          .optional()
          .describe("Optional relative subdirectory or file within REPO_ROOT"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const result = executeRepoSearch(options.repoRoot, args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "read_file_lines",
    {
      title: "Read File Lines",
      description:
        "Read 1-indexed lines [start_line, end_line] from a file inside REPO_ROOT (hard cap: 250 lines per call).",
      inputSchema: {
        file_path: z.string().min(1).describe("Relative file path inside REPO_ROOT"),
        start_line: z
          .number()
          .int()
          .positive()
          .describe("1-indexed inclusive start line"),
        end_line: z
          .number()
          .int()
          .positive()
          .describe("1-indexed inclusive end line (max 250 lines per call)"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const result = executeReadFileLines(options.repoRoot, args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "get_git_diff",
    {
      title: "Get Git Diff",
      description:
        "Safely compute unified git diff between two validated git refs inside REPO_ROOT.",
      inputSchema: {
        base_ref: z.string().min(1).describe("Base git ref (branch, tag, or SHA)"),
        head_ref: z.string().min(1).describe("Head git ref (branch, tag, or SHA)"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const result = await executeGetGitDiff(options.repoRoot, args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "propose_patch",
    {
      title: "Propose Patch (Approval Gated)",
      description:
        "Never modifies files on disk. Validates target file exists in REPO_ROOT and creates a PENDING_APPROVAL proposal record.",
      inputSchema: {
        file_path: z.string().min(1).describe("Relative target file path inside REPO_ROOT"),
        unified_diff: z.string().min(1).describe("Proposed unified diff"),
        rationale: z.string().min(1).describe("Engineering rationale for the proposed patch"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        const result = await executeProposePatch(
          options.repoRoot,
          approvalStore,
          args,
          options.runId ? { runId: options.runId } : {},
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  return { server, approvalStore };
}
