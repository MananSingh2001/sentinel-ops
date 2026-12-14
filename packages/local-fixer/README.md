# SentinelOps — Slim Local Fixer (`@sentinel-ops/local-fixer`)

An isolated, human-gated local runner that imports `handoff.json` bundles exported by the hosted Vercel scanner, inspects your cloned repository via path-guarded MCP tools, proposes patches using local **Ollama (`llama3.2:3b`)**, and applies changes **only after explicit human approval**.

## What You Need

1. **Node.js 20+** and **pnpm 9+**
2. **Git** clone of the target repository on your local machine
3. **Ollama** running locally (`http://localhost:11434`) with `ollama pull llama3.2:3b`
   - Configured with `OLLAMA_NUM_CTX=4096` and `temperature: 0` so `llama3.2:3b` fits cleanly in 4 GB VRAM.
4. *(Optional)* `GEMINI_API_KEY` in `.env` if you want cloud escalation when local Ollama cannot produce a valid diff.

## How It Works

1. You run a public scan in the hosted Vercel UI (`/scan`) and click **Download `handoff.json`**.
2. You import `handoff.json` into `@sentinel-ops/local-fixer` (via CLI or local web UI).
3. For each finding, the runner reads exact bounded lines from `REPO_ROOT` through `@sentinel-ops/mcp-repo-server`, redacts any secrets before invoking Ollama, and stages a `PENDING_APPROVAL` proposal (`propose_patch`).
4. You review the unified diff in the local Approval Queue and click **Approve & Apply to Disk** or **Reject**.

## How to Run Locally

```bash
# 1. Copy environment template and point REPO_ROOT to your local repo clone
cp packages/local-fixer/.env.example packages/local-fixer/.env

# 2. Build shared workspace dependencies and local-fixer
pnpm --filter @sentinel-ops/shared build
pnpm --filter @sentinel-ops/mcp-repo-server build
pnpm --filter @sentinel-ops/local-fixer build

# 3A. Start the local Approval Queue web UI (http://127.0.0.1:4010)
pnpm --filter @sentinel-ops/local-fixer run serve

# 3B. Or drive via CLI
pnpm --filter @sentinel-ops/local-fixer run cli -- import ./handoff.json
pnpm --filter @sentinel-ops/local-fixer run cli -- list
pnpm --filter @sentinel-ops/local-fixer run cli -- approve <proposal_id>
```

## Scope & Safety Boundaries

- **Included:** `FixHandoffBundle` v1.0.0 importer, guarded MCP repository tools (`repo_search`, `read_file_lines`, `get_git_diff`, `propose_patch`), local Ollama (`llama3.2:3b`) client, optional Gemini fallback, and atomic unified-diff applier.
- **Excluded:** Internal benchmarks (`evals/`), private runbooks, `.env` secrets, PostgreSQL/Docker requirements, and personal credentials.
- **No Silent Repo Writes:** `propose_patch` never modifies files on disk; patches apply only inside `REPO_ROOT` after explicit `APPROVED` status.
- **Path Containment:** Rejects `..` traversal, symlink escapes outside `REPO_ROOT`, `.git/`, `.env*`, and private key files.
- **No Auto-Commit / Auto-Push:** Git commits and pushes remain strictly under your manual control.
