# SentinelOps Slim Package Isolation & Distribution Plan

This document defines the exact security and code boundaries separating the **Hosted Vercel Scanner**, the **Slim Local Fixer Runner**, and **Private / Internal Monorepo Assets**.

## 1. Included in Slim Local Fixer (`packages/local-fixer`)
Only the minimal, user-owned local runtime is packaged here:
- `packages/local-fixer/package.json` & `.env.example` (`REPO_ROOT`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_NUM_CTX <= 4096`, optional `GEMINI_API_KEY`, `LOCAL_FIXER_PORT`)
- `packages/local-fixer/src/handoffImporter.ts` — Validates `FixHandoffBundle` (`schemaVersion: "1.0.0"`)
- `packages/local-fixer/src/patchApplier.ts` — Parses unified diffs and applies them to `REPO_ROOT` **only** after explicit human approval (`APPROVED`)
- `packages/local-fixer/src/runner.ts` — Connects via MCP (`@sentinel-ops/mcp-repo-server`) to `REPO_ROOT`, invokes local Ollama (`llama3.2:3b`) + optional Gemini escalation, and queues `PENDING_APPROVAL` diffs
- `packages/local-fixer/src/server.ts` & `src/cli.ts` — Local approval UI & CLI (`load`, `list`, `approve`, `reject`)
- Workspace dependencies: `@sentinel-ops/shared` (schemas & redactor) and `@sentinel-ops/mcp-repo-server` (path-guarded MCP tools)

## 2. Hosted Vercel Scanner (`apps/web`)
- `apps/web/src/app/api/scan/route.ts` & `apps/web/src/lib/githubScanner.ts`
- `apps/web/src/app/scan/page.tsx` & `apps/web/src/components/RepoScanner.tsx`
- Only accepts public `https://github.com/<owner>/<repo>` URLs, enforces SSRF/file/byte/timeout limits, redacts secrets pre-LLM, and emits `FixHandoffBundle` (`handoff.json`).

## 3. Excluded from Slim Local Fixer (Never Distributed)
- `.env`, `.env.local`, personal API keys (`GEMINI_API_KEY`, `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`)
- `evals/` golden datasets, fixtures, and benchmark scorecards
- `infra/` Docker/PostgreSQL migrations and internal runbooks
- `apps/api/` full multi-tenant orchestrator and webhook server
- `apps/web/` hosted Vercel frontend
