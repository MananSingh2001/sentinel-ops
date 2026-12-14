-- SentinelOps PostgreSQL 16 + pgvector initialization
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Runbook chunks for hybrid dense (pgvector) + sparse (tsvector) retrieval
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
  -- 768 dims matches Ollama nomic-embed-text
  embedding vector(768),
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(section_title, '') || ' ' || content)
  ) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doc_path, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_tsv
  ON runbook_chunks USING GIN (content_tsv);

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_embedding_hnsw
  ON runbook_chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_runbook_chunks_access_scope
  ON runbook_chunks (access_scope);

-- Trace runs and structured event stream for observability & cost attribution
CREATE TABLE IF NOT EXISTS trace_runs (
  run_id UUID PRIMARY KEY,
  input_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  routing_tier TEXT NOT NULL,
  total_latency_ms INTEGER,
  estimated_cost_usd NUMERIC(10, 6) NOT NULL DEFAULT 0,
  estimated_savings_usd NUMERIC(10, 6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS trace_events (
  event_id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES trace_runs(run_id) ON DELETE CASCADE,
  span_id TEXT NOT NULL,
  parent_span_id TEXT,
  stage TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trace_events_run_id
  ON trace_events (run_id, created_at);

-- Human-in-the-loop approval gates for propose_patch proposals
CREATE TABLE IF NOT EXISTS approval_gates (
  gate_id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES trace_runs(run_id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  unified_diff TEXT NOT NULL,
  rationale TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  reviewer TEXT,
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_approval_gates_status
  ON approval_gates (status, created_at);
