import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import "dotenv/config";
import { SlimLocalFixer } from "./runner.js";

async function runCli(argv: string[]): Promise<void> {
  const [command, arg] = argv;
  const repoRoot = process.env.REPO_ROOT ?? process.cwd();
  const fixer = new SlimLocalFixer({ repoRoot });

  switch (command) {
    case "import": {
      if (!arg) {
        throw new Error("Usage: cli import <path-to-handoff.json>");
      }
      const raw = fs.readFileSync(path.resolve(arg), "utf8");
      const result = await fixer.importHandoffBundle(JSON.parse(raw));
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "list": {
      const items = await fixer.listProposals();
      console.log(JSON.stringify(items, null, 2));
      return;
    }

    case "approve": {
      if (!arg) {
        throw new Error("Usage: cli approve <proposal_id>");
      }
      const outcome = await fixer.approveProposal(arg);
      console.log(JSON.stringify(outcome, null, 2));
      return;
    }

    case "reject": {
      if (!arg) {
        throw new Error("Usage: cli reject <proposal_id>");
      }
      const outcome = await fixer.rejectProposal(arg);
      console.log(JSON.stringify(outcome, null, 2));
      return;
    }

    default: {
      console.log(
        [
          "SentinelOps Slim Local Fixer CLI",
          "Commands:",
          "  import <handoff.json>   Validate bundle, inspect REPO_ROOT via MCP, stage PENDING_APPROVAL patches",
          "  list                    List queued patch proposals",
          "  approve <proposal_id>   Apply approved unified diff inside REPO_ROOT",
          "  reject <proposal_id>    Reject proposal without touching files",
        ].join("\n"),
      );
      if (command) {
        process.exitCode = 1;
      }
    }
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
