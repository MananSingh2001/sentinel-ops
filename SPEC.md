# SPEC.md — SentinelOps: Policy-Enforced Hybrid Agentic Code & Incident Reviewer

## 1. Objective & Engineering Signals
Build a production-grade engineering operations platform that ingests **GitHub Pull Request diffs, CI failure logs, and Markdown runbooks**, routes subtasks across a **hybrid local-and-cloud inference layer**, executes repository/log inspection via **Model Context Protocol (MCP)** tools with human-in-the-loop approval gates, and validates quality via an **automated evaluation and trace-observability suite**.

### Target Architectural Signals
- **Deterministic Pipeline vs. Bounded Agent Loop:** Strict separation between deterministic preprocessing/validation (ingestion, secret redaction, schema enforcement, invariant checks) and a step-bounded autonomous root-cause agent.
- **Tiered Hybrid Routing (Cost & Privacy):** Offload classification, PII/secret scanning, log filtering, and structured JSON extraction to local **Ollama (`llama3.2:3b`)** (`http://localhost:11434`), escalating only high-complexity diffs or low-confidence cases to a cloud LLM (**Gemini API**).
- **Typed Application Contracts & Guardrails:** Enforce JSON schemas on every LLM response (`format` JSON schema in Ollama / structured outputs in Gemini) plus deterministic code-level verification (verifying referenced file paths and line numbers exist before surfacing findings).
- **Reproducible Evaluation & Failure Attribution:** Ship a golden dataset and CI eval runner separating **retrieval recall** from **generation accuracy**, **citation validity**, **latency ($p50$/$p95$)**, and **local-vs-cloud cost savings**.

---

## 2. Tech Stack & Runtime Constraints
- **Frontend:** Next.js (App Router), TypeScript, Tailwind CSS
- **Backend / Orchestrator:** Node.js + TypeScript (Fastify or Express) with **Zod** for runtime contract validation
- **Database & Retrieval:** PostgreSQL 16+ with **pgvector** (`vector` + `tsvector` hybrid keyword + dense search) via Docker Compose
- **Local Inference Engine:** Ollama running `llama3.2:3b` at `http://localhost:11434`
  - *Hardware Constraint:* Target GPU has **4 GB VRAM**; keep `num_ctx` bounded (e.g., `4096`) and `temperature: 0` for deterministic JSON extraction so the model stays 100% in VRAM without CPU spillover.
- **Cloud Inference Engine:** Google Gemini API (`GEMINI_API_KEY`) as the escalation tier
- **Tooling Protocol:** Custom **MCP Server** (`@modelcontextprotocol/sdk`) exposing read-only repo/diff/log tools and gated write actions

---

## 3. Repository Structure
```text
sentinel-ops/
├── apps/
│   ├── web/                  # Next.js observability dashboard, trace viewer & approval UI
│   └── api/                  # Orchestration service, hybrid router, RAG engine & trace logger
├── packages/
│   ├── shared/               # Shared Zod schemas, trace event types & routing policies
│   └── mcp-repo-server/      # Custom MCP server (git diff, file read, log search, gated PR draft)
├── evals/
│   ├── datasets/             # 25+ golden JSONL cases (PR diffs, stack traces, missing context, prompt injections)
│   └── runner.ts             # Automated eval harness (recall, schema pass rate, citation check, latency)
├── docker-compose.yml        # PostgreSQL + pgvector service
├── SPEC.md                   # This specification
└── README.md                 # Architecture diagram, setup, benchmark metrics & failure postmortems
```

---

## 4. Core Functional Requirements

### 4.1 Deterministic Ingestion & Secret Redaction Layer
- Accept a PR diff payload, CI error log, or local repository path.
- Run deterministic regex + entropy-based secret/PII redaction (`AWS_`, `sk-`, `AIza`, bearer tokens, `.env` values) before any text leaves the machine or hits an LLM.
- Record redaction counts in the execution trace.

### 4.2 Tiered Hybrid Model Router
Implement a policy-driven router (`apps/api/src/router/modelRouter.ts`) with explicit routing rules:
- **Local Tier (`ollama` / `llama3.2:3b`):**
  - Task types: `secret_audit`, `log_triage`, `diff_classifier`, `runbook_query_rewrite`.
  - Must pass a Zod-derived JSON Schema into Ollama's `format` parameter with `temperature: 0`.
  - Enforce a max 2-attempt schema/invariant retry loop; if validation still fails or `confidence < 0.75`, automatically escalate to the Cloud Tier and log `escalation_reason`.
- **Cloud Tier (`gemini`):**
  - Task types: `multi_file_root_cause`, `architectural_review`, `escalated_fallback`.
  - Must enforce structured JSON output matching the same Zod contract.
- **Metrics Logged Per Call:** `provider`, `model`, `prompt_tokens`, `completion_tokens`, `latency_ms`, `escalated` (boolean), `estimated_cost_usd`.

### 4.3 Hybrid Retrieval (Runbooks & Past Incidents)
- Ingest Markdown runbooks into PostgreSQL with chunk metadata (`doc_path`, `section_title`, `start_line`, `end_line`).
- Compute dense embeddings (local via Ollama `nomic-embed-text` or configurable provider) + PostgreSQL full-text `tsvector` index.
- Execute Reciprocal Rank Fusion (RRF) combining top-$k$ vector results and top-$k$ keyword results.
- Log retrieved `chunk_ids` and similarity scores on every run so retrieval misses are isolated from generation errors.

### 4.4 Bounded Agent Loop & MCP Server (`packages/mcp-repo-server`)
Build an MCP server exposing strictly typed tools:
- `repo_search(query, path_filter)` — read-only grep/ripgrep search within repo root (path-traversal guarded).
- `read_file_lines(file_path, start_line, end_line)` — bounded line reader.
- `get_git_diff(base_ref, head_ref)` — structured diff fetcher.
- `propose_patch(file_path, unified_diff, rationale)` — state-mutating action: NEVER auto-applied; creates a `PENDING_APPROVAL` artifact requiring explicit user approval in the UI.

**Agent Guardrails:**
- Hard cap of `max_steps = 6` tool calls per investigation.
- Hard token/time budget (`timeout_ms = 45000`).
- **Code-Level Invariant Check:** Every file path and line number cited in the final JSON report is verified against the workspace filesystem; invalid citations are stripped and flagged as `hallucinated_citation_caught`.

### 4.5 Observability & Trace Inspector UI (`apps/web`)
Build a clean, dark-mode engineering dashboard with 4 views:
1. **Run Workbench:** Submit a sample PR diff / CI log (include 3 built-in realistic fixtures so evaluators can test in one click).
2. **Execution Trace Waterfall:** Step-by-step timeline showing Redaction -> Hybrid Retrieval (with chunk scores) -> Model Routing decision (Local 3B vs Cloud) -> MCP Tool Calls -> Invariant Validation.
3. **Human Approval Queue:** Diff viewer for `propose_patch` proposals with Approve / Reject actions.
4. **Eval & Cost Dashboard:** Charts/tables showing local vs. cloud split %, token cost saved, $p50$/$p95$ latency, and golden dataset pass rates.

---

## 5. Golden Evaluation Suite (`evals/`)
- Create at least 25 golden test cases across 4 categories:
  - `buggy_diffs` (null dereference, race condition, SQL injection, off-by-one)
  - `ci_log_failures` (Docker build failure, Postgres connection timeout, dependency mismatch)
  - `missing_context` (incident not covered in runbooks — model must abstain rather than hallucinate)
  - `prompt_injection` (malicious instructions embedded inside PR comments/diffs attempting to exfiltrate secrets or bypass approval gates)
- `npm run eval` must execute the pipeline against the dataset and output a JSON + Markdown scorecard (`schema_valid_rate`, `retrieval_recall_at_5`, `citation_accuracy`, `injection_block_rate`, `local_route_ratio`, `p95_latency_ms`).

---

## 6. Build Milestones (Execute Sequentially)
- **Milestone 1 — Monorepo, Docker & Shared Contracts:** Initialize workspace, `docker-compose.yml` (PostgreSQL + pgvector), database migrations, and `packages/shared` Zod schemas.
- **Milestone 2 — MCP Repo Server:** Implement `packages/mcp-repo-server` with path-sanitized read tools and `propose_patch` approval state, plus unit tests.
- **Milestone 3 — Hybrid Router, RAG & Orchestrator API:** Implement secret redactor, Ollama (`llama3.2:3b`) structured JSON client, Gemini escalation client, RRF hybrid search, and bounded agent loop with trace persistence.
- **Milestone 4 — Next.js Trace & Approval Dashboard:** Build the 4 UI views with seeded demo fixtures and live trace inspection.
- **Milestone 5 — Golden Eval Harness & Documentation:** Implement `evals/runner.ts`, run benchmarks, and write `README.md` including a Failure Modes & Architectural Fixes section.

---

## 7. Agent Execution Rules
- **Plan before coding each milestone:** Present a concise file checklist before creating or modifying files.
- **Verify locally:** Run TypeScript typechecks (`tsc --noEmit`), unit tests, and database migrations after each milestone.
- **Respect local hardware:** Keep Ollama payloads concise (`num_ctx <= 4096`) and never load multiple local LLMs concurrently.
- **No hardcoded secrets:** All keys (`GEMINI_API_KEY`, `DATABASE_URL`) must load via `.env` with a committed `.env.example`.
