import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpRepoServer } from "./server.js";

export * from "./security/pathGuard.js";
export * from "./store/approvalStore.js";
export * from "./tools/repoSearch.js";
export * from "./tools/readFileLines.js";
export * from "./tools/getGitDiff.js";
export * from "./tools/proposePatch.js";
export * from "./server.js";

async function main(): Promise<void> {
  const repoRoot = process.env.REPO_ROOT ?? process.cwd();
  const { server } = createMcpRepoServer({ repoRoot });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err: unknown) => {
    console.error("Failed to start sentinel-ops-mcp-repo-server:", err);
    process.exitCode = 1;
  });
}
