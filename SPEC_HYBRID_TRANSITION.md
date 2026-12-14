# SentinelOps — Hybrid Cloud-Triage & Slim Local Fixer Specification (`SPEC_HYBRID_TRANSITION.md`)

This specification defines the transition of SentinelOps from a single-machine local workbench into a two-part hybrid system:

- **Hosted Cloud Scanner & Triage UI (Vercel):** Scans public GitHub repositories within strict time, file, and API-rate budgets, redacts secrets/PII before any model call, identifies likely issues with file/line references, and exports a structured Fix Handoff bundle.
- **Slim Local Fixer Runner (User's Machine):** A minimal, isolated local package that contains only the local MCP file/diff/patch tools, local LLM (Ollama) + optional cloud escalation client, human-gated patch queue (`PENDING_APPROVAL`), and handoff importer—keeping internal/private repository assets separated and running fixes safely against the user's own local codebase.

---

## 1. System Architecture & Trust Boundaries

```text
[Visitor Browser]
       │
       ├── 1. Paste Public GitHub Repo URL + Optional Log/PR Notes
       ▼
[Vercel Web & Scan API]
       ├── Validate URL (public github.com only; block private/local/SSRF targets)
       ├── Map File Tree (skip node_modules, .git, lockfiles, binaries, oversized files)
       ├── Deterministic Secret & PII Redactor (pre-LLM)
       ├── Bounded Triage Analyzer (Structured findings)
       └── Export Fix Handoff (JSON + Markdown instructions)
               │
               │  2. User clones/opens target repo locally + downloads Fix Handoff
               ▼
[User Local Machine — Slim Local Runner]
       ├── .env (user's REPO_ROOT, OLLAMA_BASE_URL, optional GEMINI_API_KEY)
       ├── Ollama (e.g., llama3.2:3b) + optional Gemini escalation
       ├── MCP Repo Server (path-traversal guarded search/read/diff/propose_patch)
       └── Human Approval Queue (PENDING_APPROVAL -> explicit Approve/Reject)
```

### Trust & Safety Invariants
- **No Silent Repo Writes:** `propose_patch` creates a `PENDING_APPROVAL` proposal; files on disk change only after explicit human approval, and Git commits/pushes remain strictly under user control.
- **Path Containment:** Every local file access resolves against `REPO_ROOT` and rejects `..`, symlink escapes outside `REPO_ROOT`, or access to sensitive secret files (such as `.env`, `.ssh`, key/pem files).
- **Selective Code Distribution:** The slim local runner ships only the local runtime, MCP tools, handoff schema/importer, and `.env.example`—excluding private benchmarks, internal notes, or credentials.
- **Deterministic Redaction First:** Secrets (`AKIA...`, `sk-...`, `AIza...`, `ghp_...`, bearer/JWT tokens, `KEY=SECRET` patterns) and sensitive PII are masked before external or local LLM calls.

---

## 2. Shared Contracts & Handoff Schema (`packages/shared`)
All data exchanged between the hosted Vercel scanner and the local runner uses versioned schemas (`schemaVersion: "1.0.0"`):
- `RepoScanRequest`: `repoUrl`, `focusNotes?`, `maxFiles` (default `30`, max `50`), `maxTotalBytes` (default `250_000`).
- `ScanFinding`: `id`, `severity` (`high | medium | low`), `category` (`security | bug | reliability | config | maintainability`), `title`, `filePath`, `lineHint?`, `evidence`, `recommendedLocalAction`.
- `FixHandoffBundle`: `schemaVersion: "1.0.0"`, `generatedAt`, `sourceRepo`, `scanLimits`, `findings`, `localSetup`.

---

## 3. Phased Implementation Milestones
- **Milestone A — Shared Handoff Contract & Repo Isolation Plan**
- **Milestone B — Hosted Public-Repo Scanner API & Handoff Generator (Vercel)**
- **Milestone C — Vercel Triage & "Continue Locally" UI**
- **Milestone D — Slim Local Fixer Package & Handoff Importer**
- **Milestone E — Human Approval Queue & End-to-End Verification**
