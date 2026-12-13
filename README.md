# SentinelOps

**Policy-Enforced Hybrid Agentic Code & Incident Reviewer**

SentinelOps ingests GitHub Pull Request diffs, CI failure logs, local repository references, and Markdown runbooks, runs deterministic secret/PII redaction and hybrid RAG retrieval (`pgvector` + `tsvector` with Reciprocal Rank Fusion), routes tasks across a local-first **Ollama (`llama3.2:3b`)** and cloud **Gemini API** tier, inspects code through a sandboxed **Model Context Protocol (MCP)** server with human-in-the-loop patch approval gates, and logs full execution traces for cost and quality attribution.

See [SPEC.md](./SPEC.md) for the full specification.

---

## Architecture

```mermaid
flowchart LR
  Input["PR Diff / CI Log / Repo"] --> Redact["Deterministic Secret & PII Redactor"]
  Redact -->|"Sanitized + Injection Flags"| Rewrite["Local Query Rewrite (Ollama 3B)"]
  Rewrite --> RAG["Hybrid Retriever (pgvector + tsvector RRF)"]
  Redact --> Triage["Local Triage / Classifier (Ollama 3B, temp=0, ctx<=4096)"]
  Triage -->|"2-attempt Zod fail OR confidence < 0.75"| Cloud["Cloud Escalation (Gemini API)"]
  Triage -->|"High confidence local"| Agent["Bounded Agent Loop (max_steps=6, 45s)"]
  Cloud --> Agent
  RAG --> Agent
  Agent <-->|"repo_search / read_file_lines / get_git_diff"| MCP["MCP Repo Server (Path-Guarded)"]
  Agent -->|"propose_patch (never mutates disk)"| Gate["PENDING_APPROVAL Queue"]
  Agent --> Verify["Code-Level Citation Verifier"]
  Verify -->|"Strips invalid refs (hallucinated_citation_caught)"| Store["PostgreSQL Trace & Metrics Store"]
```

---

## Key Engineering Controls

- **Deterministic Secret & PII Redaction (`apps/api/src/pipeline/redactor.ts`):** Masks AWS keys (`AKIA...`, `AWS_*`), OpenAI/Anthropic `sk-` keys, Google `AIza` keys, GitHub `ghp_` tokens, database URLs, JWTs, Bearer tokens, `.env` values, high-entropy assignments, and email/IP PII before any model call. Flags prompt-injection patterns in PR diffs/comments.
- **Tiered Hybrid Model Router (`apps/api/src/router/modelRouter.ts`):**
  - **Local Tier (`ollama` / `llama3.2:3b`):** Handles `secret_audit`, `log_triage`, `diff_classifier`, and `runbook_query_rewrite` using Zod-derived JSON schemas in Ollama's `format` parameter, with `temperature: 0` and `num_ctx <= 4096` to fit within a **4 GB VRAM** GPU budget.
  - **Auto-Escalation (`gemini`):** Runs a max 2-attempt Zod validation retry loop locally; automatically escalates to Gemini if schema validation fails, local confidence is `< 0.75`, context exceeds local budget, or the task requires `multi_file_root_cause` / `architectural_review`.
- **Hybrid Runbook Retrieval (`apps/api/src/rag/hybridRetriever.ts`):** Chunks Markdown runbooks with `doc_path`, `section_title`, `start_line`, and `end_line`; computes 768-dim embeddings (`nomic-embed-text` with deterministic hash-projection fallback); and merges dense `pgvector` cosine rankings with PostgreSQL `ts_rank_cd` keyword rankings via **Reciprocal Rank Fusion** (`1 / (60 + rank)`).
- **Sandboxed MCP Repo Server (`packages/mcp-repo-server`):**
  - Enforces strict `REPO_ROOT` containment (`pathGuard.ts`), rejecting `..` traversals, absolute paths, symlink escapes (`realpathSync`), and secret/git files (`.env*`, `.git`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`).
  - Exposes `repo_search` (50-match cap), `read_file_lines` (250-line cap), `get_git_diff` (strict ref regex + `execFile`, no shell), and `propose_patch` (creates `PENDING_APPROVAL` records without modifying files on disk).
- **Code-Level Invariant Verification (`apps/api/src/agent/citationVerifier.ts`):** Verifies every cited `filePath` and `startLine..endLine` exists inside `REPO_ROOT`, stripping invalid citations and logging `hallucinated_citation_caught` in the run trace.

---

## Repository Structure

```text
sentinel-ops/
├── apps/
│   ├── api/                  # Fastify orchestrator, redactor, hybrid router, RRF RAG & trace store
│   └── web/                  # Next.js observability dashboard, trace viewer & approval UI (Milestone 4)
├── packages/
│   ├── shared/               # Shared Zod schemas, routing policies, trace & eval contracts
│   └── mcp-repo-server/      # Custom MCP server (repo_search, read_file_lines, get_git_diff, propose_patch)
├── infra/
│   └── postgres/             # SQL schema & pgvector initialization migrations
├── evals/
│   ├── datasets/             # Golden JSONL evaluation suite (Milestone 5)
│   └── runner.ts             # Automated eval harness (Milestone 5)
├── docker-compose.yml        # PostgreSQL 16 + pgvector service
├── SPEC.md                   # Full technical specification
└── README.md
```

---

## Milestone Status

| Milestone | Scope | Status |
| --- | --- | --- |
| **1. Monorepo, Docker & Shared Contracts** | `pnpm` workspace, `pgvector` Docker Compose, SQL migrations, `@sentinel-ops/shared` Zod schemas | Complete |
| **2. MCP Repo Server** | Path-guarded `repo_search`, `read_file_lines`, `get_git_diff`, non-mutating `propose_patch`, security & MCP tests | Complete |
| **3. Hybrid Router, RAG & Orchestrator API** | Secret redactor, Ollama & Gemini structured clients, RRF hybrid search, bounded agent loop, citation verifier, Fastify REST API | Complete |
| **4. Next.js Trace & Approval Dashboard** | Run Workbench, Trace Waterfall, Human Approval Queue, Eval & Cost Dashboard | Planned |
| **5. Golden Eval Harness & Benchmarks** | 25+ golden cases, `evals/runner.ts`, scorecard metrics & failure mode postmortems | Planned |

---

## API Endpoints (`apps/api`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Service health check |
| `POST` | `/api/runs` | Submit a `pr_diff`, `ci_log`, `local_repo`, or `runbook` payload for full pipeline execution |
| `GET` | `/api/runs` | List recent execution runs |
| `GET` | `/api/runs/:id` | Fetch run summary, findings, proposals, and step-by-step trace events |
| `GET` | `/api/proposals` | List `propose_patch` artifacts (filterable by `status`) |
| `POST` | `/api/proposals/:id/approve` | Approve a `PENDING_APPROVAL` patch proposal |
| `POST` | `/api/proposals/:id/reject` | Reject a `PENDING_APPROVAL` patch proposal |
| `POST` | `/api/runbooks/ingest` | Chunk, embed, and index a Markdown runbook into `runbook_chunks` |
| `GET` | `/api/metrics` | Aggregate local vs. cloud split, cost savings, p50/p95 latency, pending proposals & caught citations |

---

## Local Setup & Verification

### Prerequisites
- Node.js `>= 20` and `pnpm` (`8.10.0+`)
- Docker & Docker Compose (for PostgreSQL 16 + `pgvector`)
- [Ollama](https://ollama.com/) running locally (`http://localhost:11434`) with `llama3.2:3b` and `nomic-embed-text`
- A Google Gemini API key (`GEMINI_API_KEY`) for cloud escalation tasks

### Quick Start

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Configure environment variables (never commit .env)
cp .env.example .env

# 3. Start PostgreSQL 16 + pgvector
docker compose up -d

# 4. Pull local Ollama models (within 4 GB VRAM budget)
ollama pull llama3.2:3b
ollama pull nomic-embed-text

# 5. Build, typecheck, and run unit/integration tests
pnpm typecheck
pnpm build
npm test

# 6. Start the API orchestrator
pnpm --filter @sentinel-ops/api start
```

### Environment Variables (`.env.example`)

- `DATABASE_URL` — PostgreSQL connection string (when omitted, `apps/api` runs with an in-memory store for offline testing)
- `OLLAMA_BASE_URL` — Default `http://localhost:11434`
- `OLLAMA_MODEL` — Default `llama3.2:3b`
- `OLLAMA_EMBED_MODEL` — Default `nomic-embed-text`
- `OLLAMA_NUM_CTX` — Bounded to `<= 4096`
- `GEMINI_API_KEY` — Google Gemini API key for cloud escalation
- `GEMINI_MODEL` — Default `gemini-2.5-flash`
- `REPO_ROOT` — Workspace root exposed to `packages/mcp-repo-server`
- `API_PORT` — Default `4000`
- `WEB_URL` — Allowed CORS origin (default `http://localhost:3000`)
