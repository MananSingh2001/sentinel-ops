# SentinelOps Slim Package Isolation & Distribution Plan

This document defines the exact security and code boundaries separating the **Hosted Vercel Scanner**, the **Slim Local Fixer Runner**, and **Private / Internal Monorepo Assets**.

## 1. Included in Slim Local Fixer (`packages/local-fixer`)
Only the minimal, user-owned local runtime is packaged here:
- `packages/local-fixer/package.json` & `.env.example` (`REPO_ROOT`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_NUM_CTX <= 4096`, optional `GEMINI_API_KEY`, `LOCAL_FIXER_PORT`, `LOCAL_FIXER_STORE`)
- `packages/local-fixer/src/localModelClient.ts` — Pre-LLM redaction + structured JSON diff synthesis via local Ollama (`llama3.2:3b`, `temperature: 0`, `num_ctx <= 4096`) and optional Gemini fallback
- `packages/local-fixer/src/patchApplier.ts` — Parses unified diffs and applies them to `REPO_ROOT` **only** after explicit human approval (`APPROVED`), without ever running `git commit` or `git push`
- `packages/local-fixer/src/runner.ts` — Validates `FixHandoffBundle` (`schemaVersion: "1.0.0"`), connects via MCP (`@sentinel-ops/mcp-repo-server`) to `REPO_ROOT`, checks cited lines, and stages `PENDING_APPROVAL` diffs
- `packages/local-fixer/src/server.ts` & `src/cli.ts` — Local approval UI (`http://127.0.0.1:4010`) & CLI (`import <handoff.json>`, `list`, `approve <proposal_id>`, `reject <proposal_id>`)
- Workspace dependencies: `@sentinel-ops/shared` (schemas & isomorphic redactor) and `@sentinel-ops/mcp-repo-server` (path-guarded MCP tools)

## 2. Hosted Vercel Scanner (`apps/web`)
- `apps/web/src/app/api/scan/route.ts` & `apps/web/src/lib/githubScanner.ts`
- `apps/web/src/app/page.tsx`, `apps/web/src/app/scan/page.tsx`, & `apps/web/src/components/RepoScanner.tsx`
- Only accepts public `https://github.com/<owner>/<repo>` URLs, enforces SSRF/file/byte/timeout limits, redacts secrets pre-LLM, and emits `FixHandoffBundle` (`handoff.json`).

## 3. Excluded from Slim Local Fixer (Never Distributed)
- `.env`, `.env.local`, personal API keys (`GEMINI_API_KEY`, `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`)
- `evals/` golden datasets, fixtures, and benchmark scorecards
- `infra/` Docker/PostgreSQL migrations and internal runbooks
- `apps/api/` full multi-tenant orchestrator and webhook server
- `apps/web/` hosted Vercel frontend
