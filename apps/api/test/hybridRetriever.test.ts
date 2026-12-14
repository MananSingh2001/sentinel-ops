import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chunkMarkdownRunbook,
  computeReciprocalRankFusion,
  HybridRunbookRetriever,
} from "../src/rag/hybridRetriever.js";

describe("HybridRunbookRetriever & RRF scoring", () => {
  it("chunks Markdown runbooks preserving section titles and line ranges", () => {
    const md = [
      "# Postgres Incident Runbook",
      "## Connection Pool Exhaustion",
      "Check pg_stat_activity for idle in transaction connections.",
      "Increase max_connections or reduce pool idleTimeoutMillis.",
      "",
      "## Migration Lock Timeout",
      "Use lock_timeout = '3s' before running ALTER TABLE.",
    ].join("\n");

    const chunks = chunkMarkdownRunbook("runbooks/postgres.md", md);
    assert.equal(chunks.length, 3);
    assert.equal(chunks[0]?.section_title, "Postgres Incident Runbook");
    assert.equal(chunks[0]?.start_line, 1);
    assert.equal(chunks[1]?.section_title, "Connection Pool Exhaustion");
    assert.equal(chunks[1]?.start_line, 2);
    assert.equal(chunks[2]?.section_title, "Migration Lock Timeout");
    assert.equal(chunks[2]?.start_line, 6);
  });

  it("merges vector and keyword hits via Reciprocal Rank Fusion (1 / (60 + rank))", () => {
    const merged = computeReciprocalRankFusion({
      vectorHits: [
        {
          chunk_id: "c1",
          doc_path: "a.md",
          section_title: "A",
          start_line: 1,
          end_line: 10,
          content: "chunk 1",
          vector_score: 0.92,
        },
        {
          chunk_id: "c2",
          doc_path: "b.md",
          section_title: "B",
          start_line: 1,
          end_line: 10,
          content: "chunk 2",
          vector_score: 0.85,
        },
      ],
      keywordHits: [
        {
          chunk_id: "c2",
          doc_path: "b.md",
          section_title: "B",
          start_line: 1,
          end_line: 10,
          content: "chunk 2",
          keyword_score: 0.99,
        },
        {
          chunk_id: "c3",
          doc_path: "c.md",
          section_title: "C",
          start_line: 1,
          end_line: 10,
          content: "chunk 3",
          keyword_score: 0.7,
        },
      ],
      topK: 3,
    });

    // c2 appears at rank 2 in vector (1/62) and rank 1 in keyword (1/61) -> highest RRF score
    assert.equal(merged[0]?.chunk_id, "c2");
    assert.equal(merged[0]?.vector_rank, 2);
    assert.equal(merged[0]?.keyword_rank, 1);
    const expectedRrf = Number((1 / 62 + 1 / 61).toFixed(6));
    assert.equal(merged[0]?.rrf_score, expectedRrf);
  });

  it("ingests and retrieves relevant runbook chunks in-memory", async () => {
    const retriever = new HybridRunbookRetriever();
    await retriever.ingestRunbook(
      "runbooks/docker-ci.md",
      "# Docker CI\n## Layer Cache Failure\nRUN npm ci failed with ECONNRESET during build.\n",
    );
    await retriever.ingestRunbook(
      "runbooks/postgres-timeout.md",
      "# Postgres\n## Connection Timeout\nError ETIMEDOUT connecting to PostgreSQL on port 5432.\n",
    );

    const results = await retriever.search(
      "PostgreSQL connection timeout 5432 ETIMEDOUT",
      "PostgreSQL ETIMEDOUT 5432",
      2,
    );

    assert.ok(results.length >= 1);
    assert.equal(results[0]?.doc_path, "runbooks/postgres-timeout.md");
    assert.ok(results[0]!.rrf_score > 0);
  });

  it("enforces RBAC metadata pre-filtering before ranking chunks", async () => {
    const retriever = new HybridRunbookRetriever();
    await retriever.ingestRunbook(
      "runbooks/public-ci.md",
      "# Public CI\n## Bastion Health\nCheck public CI health endpoint.",
      "public",
    );
    await retriever.ingestRunbook(
      "runbooks/internal-infra.md",
      "# Infra Vault\n## Bastion Jump Host\nInternal bastion 10.42.9.200 vault-prod.internal.",
      "infra-only",
    );
    await retriever.ingestRunbook(
      "runbooks/security-vault.md",
      "# Security Vault\n## HSM Root Key\nEmergency HSM signing ceremony.",
      "security",
    );

    const publicOnly = await retriever.search(
      "bastion vault-prod.internal HSM root key",
      "bastion vault HSM",
      5,
      ["public"],
    );
    assert.ok(publicOnly.every((c) => c.visibility === "public"));
    assert.equal(
      publicOnly.some((c) => c.doc_path === "runbooks/internal-infra.md"),
      false,
    );
    assert.equal(
      publicOnly.some((c) => c.doc_path === "runbooks/security-vault.md"),
      false,
    );

    const infraAllowed = await retriever.search(
      "bastion vault-prod.internal",
      "bastion vault-prod",
      5,
      ["public", "infra-only"],
    );
    assert.ok(
      infraAllowed.some((c) => c.doc_path === "runbooks/internal-infra.md"),
    );
    assert.equal(
      infraAllowed.some((c) => c.doc_path === "runbooks/security-vault.md"),
      false,
    );
  });
});
