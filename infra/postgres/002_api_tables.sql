-- Milestone 3: Orchestrator runs, trace_steps, and patch_proposals tables
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS runbook_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_path TEXT NOT NULL,
  section_title TEXT NOT NULL DEFAULT '',
  access_scope TEXT NOT NULL DEFAULT 'public',
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  embedding vector(768),
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(section_title, '') || ' ' || content)
  ) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doc_path, chunk_index)
);

ALTER TABLE runbook_chunks
  ADD COLUMN IF NOT EXISTS access_scope TEXT NOT NULL DEFAULT 'public';

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_access_scope
  ON runbook_chunks (access_scope);

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_tsv
  ON runbook_chunks USING GIN (content_tsv);

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_embedding_hnsw
  ON runbook_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS runs (
  run_id UUID PRIMARY KEY,
  artifact_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  routing_tier TEXT NOT NULL,
  escalated BOOLEAN NOT NULL DEFAULT false,
  escalation_reason TEXT,
  redaction_report JSONB NOT NULL,
  retrieved_chunks JSONB NOT NULL DEFAULT '[]'::jsonb,
  analysis_output JSONB,
  hallucinated_citations_caught INTEGER NOT NULL DEFAULT 0,
  total_latency_ms INTEGER,
  actual_cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  baseline_cloud_cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  savings_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_runs_created_at
  ON runs (created_at DESC);

CREATE TABLE IF NOT EXISTS trace_steps (
  step_id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  span_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  event_type TEXT NOT NULL,
  task_type TEXT,
  provider TEXT,
  model TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  latency_ms INTEGER,
  escalated BOOLEAN NOT NULL DEFAULT false,
  escalation_reason TEXT,
  estimated_cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trace_steps_run_id
  ON trace_steps (run_id, created_at ASC);

CREATE TABLE IF NOT EXISTS patch_proposals (
  proposal_id UUID PRIMARY KEY,
  run_id UUID REFERENCES runs(run_id) ON DELETE SET NULL,
  file_path TEXT NOT NULL,
  unified_diff TEXT NOT NULL,
  rationale TEXT NOT NULL,
  risk_level TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  reviewer TEXT,
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_patch_proposals_status
  ON patch_proposals (status, created_at DESC);
