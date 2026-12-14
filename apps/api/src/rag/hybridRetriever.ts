import crypto from "node:crypto";
import type { Pool } from "pg";
import {
  RetrievedChunkSchema,
  type RetrievedChunk,
  type RunbookVisibility,
} from "@sentinel-ops/shared";
import type { OllamaClient } from "../llm/ollamaClient.js";

export interface RunbookChunkInput {
  chunk_id: string;
  doc_path: string;
  section_title: string;
  visibility: RunbookVisibility;
  start_line: number;
  end_line: number;
  chunk_index: number;
  content: string;
  content_sha256: string;
  embedding: number[];
}

export interface VectorSearchHit {
  chunk_id: string;
  doc_path: string;
  section_title: string;
  visibility?: RunbookVisibility;
  start_line: number;
  end_line: number;
  content: string;
  vector_score: number;
}

export interface KeywordSearchHit {
  chunk_id: string;
  doc_path: string;
  section_title: string;
  visibility?: RunbookVisibility;
  start_line: number;
  end_line: number;
  content: string;
  keyword_score: number;
}

export interface EmbeddingProvider {
  embed(text: string): Promise<number[]>;
}

/**
 * Deterministic 768-dim L2-normalized feature-hashing fallback when Ollama
 * `nomic-embed-text` is unavailable.
 */
export function deterministicHashEmbedding(text: string, dims = 768): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);

  for (const token of tokens) {
    const hash = crypto.createHash("sha256").update(token).digest();
    const idx = hash.readUInt16BE(0) % dims;
    const sign = (hash[2] ?? 0) % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign;
  }

  let normSq = 0;
  for (const val of vec) {
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    return vec;
  }
  return vec.map((val) => Number((val / norm).toFixed(6)));
}

export class HybridEmbeddingProvider implements EmbeddingProvider {
  private readonly ollama: OllamaClient | undefined;

  constructor(ollama?: OllamaClient) {
    this.ollama = ollama;
  }

  async embed(text: string): Promise<number[]> {
    if (this.ollama) {
      try {
        const vec = await this.ollama.embed(text);
        if (vec.length === 768) {
          return vec;
        }
      } catch {
        // Fall through cleanly to deterministic embedding if local Ollama is offline
      }
    }
    return deterministicHashEmbedding(text, 768);
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) {
    return 0;
  }
  const sim = dot / denom;
  return Math.max(0, Math.min(1, sim));
}

export function chunkMarkdownRunbook(
  docPath: string,
  markdown: string,
  maxLinesPerChunk = 40,
  visibility: RunbookVisibility = "public",
): Omit<RunbookChunkInput, "embedding">[] {
  const lines = markdown.split(/\r?\n/);
  const sections: Array<{
    title: string;
    startLine: number;
    endLine: number;
    lines: string[];
  }> = [];

  let currentTitle = docPath;
  let currentStart = 1;
  let currentLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line);
    if (headingMatch && currentLines.length > 0) {
      sections.push({
        title: currentTitle,
        startLine: currentStart,
        endLine: i,
        lines: currentLines,
      });
      currentTitle = headingMatch[1]?.trim() || currentTitle;
      currentStart = i + 1;
      currentLines = [line];
    } else {
      if (headingMatch && currentLines.length === 0) {
        currentTitle = headingMatch[1]?.trim() || currentTitle;
      }
      currentLines.push(line);
    }
  }

  if (currentLines.length > 0) {
    sections.push({
      title: currentTitle,
      startLine: currentStart,
      endLine: lines.length,
      lines: currentLines,
    });
  }

  const chunks: Omit<RunbookChunkInput, "embedding">[] = [];
  let chunkIndex = 0;

  for (const section of sections) {
    for (let offset = 0; offset < section.lines.length; offset += maxLinesPerChunk) {
      const slice = section.lines.slice(offset, offset + maxLinesPerChunk);
      const content = slice.join("\n").trim();
      if (content.length === 0) {
        continue;
      }
      const startLine = section.startLine + offset;
      const endLine = startLine + slice.length - 1;
      const contentSha = crypto
        .createHash("sha256")
        .update(content, "utf8")
        .digest("hex");

      chunks.push({
        chunk_id: crypto
          .createHash("sha256")
          .update(`${docPath}:${chunkIndex}:${contentSha}`)
          .digest("hex")
          .slice(0, 24),
        doc_path: docPath,
        section_title: section.title,
        visibility,
        start_line: startLine,
        end_line: endLine,
        chunk_index: chunkIndex,
        content,
        content_sha256: contentSha,
      });
      chunkIndex += 1;
    }
  }

  return chunks;
}

/**
 * Reciprocal Rank Fusion (RRF): sum_i 1 / (k + rank_i), default k = 60.
 */
export function computeReciprocalRankFusion(params: {
  vectorHits: VectorSearchHit[];
  keywordHits: KeywordSearchHit[];
  topK?: number;
  k?: number;
}): RetrievedChunk[] {
  const k = params.k ?? 60;
  const topK = params.topK ?? 5;

  const merged = new Map<
    string,
    {
      chunk_id: string;
      doc_path: string;
      section_title: string;
      visibility: RunbookVisibility;
      start_line: number;
      end_line: number;
      content: string;
      vector_rank?: number;
      keyword_rank?: number;
      vector_score?: number;
      keyword_score?: number;
      rrf_score: number;
    }
  >();

  params.vectorHits.forEach((hit, index) => {
    const rank = index + 1;
    const score = 1 / (k + rank);
    merged.set(hit.chunk_id, {
      chunk_id: hit.chunk_id,
      doc_path: hit.doc_path,
      section_title: hit.section_title,
      visibility: hit.visibility ?? "public",
      start_line: hit.start_line,
      end_line: hit.end_line,
      content: hit.content,
      vector_rank: rank,
      vector_score: Number(hit.vector_score.toFixed(6)),
      rrf_score: score,
    });
  });

  params.keywordHits.forEach((hit, index) => {
    const rank = index + 1;
    const score = 1 / (k + rank);
    const existing = merged.get(hit.chunk_id);
    if (existing) {
      existing.keyword_rank = rank;
      existing.keyword_score = Number(hit.keyword_score.toFixed(6));
      existing.rrf_score += score;
    } else {
      merged.set(hit.chunk_id, {
        chunk_id: hit.chunk_id,
        doc_path: hit.doc_path,
        section_title: hit.section_title,
        visibility: hit.visibility ?? "public",
        start_line: hit.start_line,
        end_line: hit.end_line,
        content: hit.content,
        keyword_rank: rank,
        keyword_score: Number(hit.keyword_score.toFixed(6)),
        rrf_score: score,
      });
    }
  });

  return Array.from(merged.values())
    .sort((a, b) => b.rrf_score - a.rrf_score)
    .slice(0, topK)
    .map((item) =>
      RetrievedChunkSchema.parse({
        ...item,
        rrf_score: Number(item.rrf_score.toFixed(6)),
      }),
    );
}

export class HybridRunbookRetriever {
  private readonly pool: Pool | undefined;
  private readonly embedder: EmbeddingProvider;
  private readonly memoryChunks: RunbookChunkInput[] = [];

  constructor(options: { pool?: Pool; embedder?: EmbeddingProvider } = {}) {
    this.pool = options.pool;
    this.embedder = options.embedder ?? new HybridEmbeddingProvider();
  }

  async ingestRunbook(
    docPath: string,
    markdown: string,
    visibility: RunbookVisibility = "public",
  ): Promise<{ chunksIngested: number; chunkIds: string[] }> {
    const rawChunks = chunkMarkdownRunbook(docPath, markdown, 40, visibility);
    const chunkIds: string[] = [];

    for (const raw of rawChunks) {
      const embedding = await this.embedder.embed(
        `${raw.section_title}\n${raw.content}`,
      );
      const chunk: RunbookChunkInput = { ...raw, embedding };
      chunkIds.push(chunk.chunk_id);

      if (this.pool) {
        const vectorLiteral = `[${embedding.join(",")}]`;
        await this.pool.query(
          `INSERT INTO runbook_chunks
            (doc_path, section_title, visibility, start_line, end_line, chunk_index, content, content_sha256, embedding, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10::jsonb)
           ON CONFLICT (doc_path, chunk_index) DO UPDATE SET
             section_title = EXCLUDED.section_title,
             visibility = EXCLUDED.visibility,
             start_line = EXCLUDED.start_line,
             end_line = EXCLUDED.end_line,
             content = EXCLUDED.content,
             content_sha256 = EXCLUDED.content_sha256,
             embedding = EXCLUDED.embedding,
             metadata = EXCLUDED.metadata,
             updated_at = now()`,
          [
            chunk.doc_path,
            chunk.section_title,
            chunk.visibility,
            chunk.start_line,
            chunk.end_line,
            chunk.chunk_index,
            chunk.content,
            chunk.content_sha256,
            vectorLiteral,
            JSON.stringify({ external_chunk_id: chunk.chunk_id, visibility: chunk.visibility }),
          ],
        );
      } else {
        const idx = this.memoryChunks.findIndex(
          (c) =>
            c.doc_path === chunk.doc_path &&
            c.chunk_index === chunk.chunk_index,
        );
        if (idx >= 0) {
          this.memoryChunks[idx] = chunk;
        } else {
          this.memoryChunks.push(chunk);
        }
      }
    }

    return { chunksIngested: chunkIds.length, chunkIds };
  }

  async search(
    semanticQuery: string,
    keywordQuery: string,
    topK = 5,
    allowedVisibilities: RunbookVisibility[] = ["public"],
  ): Promise<RetrievedChunk[]> {
    const queryEmbedding = await this.embedder.embed(semanticQuery);
    const candidateLimit = Math.max(topK * 3, 15);
    const visibilities =
      allowedVisibilities.length > 0 ? allowedVisibilities : (["public"] as RunbookVisibility[]);

    if (this.pool) {
      const vectorLiteral = `[${queryEmbedding.join(",")}]`;
      const [vecRes, kwRes] = await Promise.all([
        this.pool.query<{
          id: string;
          doc_path: string;
          section_title: string;
          visibility: RunbookVisibility;
          start_line: number;
          end_line: number;
          content: string;
          vector_score: number;
        }>(
          `SELECT id::text AS id, doc_path, section_title, visibility, start_line, end_line, content,
                  GREATEST(0, LEAST(1, 1 - (embedding <=> $1::vector)))::float8 AS vector_score
           FROM runbook_chunks
           WHERE embedding IS NOT NULL
             AND visibility = ANY($3::text[])
           ORDER BY embedding <=> $1::vector ASC
           LIMIT $2`,
          [vectorLiteral, candidateLimit, visibilities],
        ),
        this.pool.query<{
          id: string;
          doc_path: string;
          section_title: string;
          visibility: RunbookVisibility;
          start_line: number;
          end_line: number;
          content: string;
          keyword_score: number;
        }>(
          `SELECT id::text AS id, doc_path, section_title, visibility, start_line, end_line, content,
                  ts_rank_cd(content_tsv, websearch_to_tsquery('english', $1))::float8 AS keyword_score
           FROM runbook_chunks
           WHERE visibility = ANY($3::text[])
             AND content_tsv @@ websearch_to_tsquery('english', $1)
           ORDER BY keyword_score DESC
           LIMIT $2`,
          [keywordQuery, candidateLimit, visibilities],
        ),
      ]);

      return computeReciprocalRankFusion({
        vectorHits: vecRes.rows.map((r) => ({
          chunk_id: r.id,
          doc_path: r.doc_path,
          section_title: r.section_title,
          visibility: r.visibility,
          start_line: r.start_line,
          end_line: r.end_line,
          content: r.content,
          vector_score: Number(r.vector_score),
        })),
        keywordHits: kwRes.rows.map((r) => ({
          chunk_id: r.id,
          doc_path: r.doc_path,
          section_title: r.section_title,
          visibility: r.visibility,
          start_line: r.start_line,
          end_line: r.end_line,
          content: r.content,
          keyword_score: Number(r.keyword_score),
        })),
        topK,
      });
    }

    // In-memory parity for offline tests with strict RBAC metadata pre-filtering
    const allowedSet = new Set<RunbookVisibility>(visibilities);
    const authorizedChunks = this.memoryChunks.filter((chunk) =>
      allowedSet.has(chunk.visibility),
    );

    const vectorHits: VectorSearchHit[] = authorizedChunks
      .map((chunk) => ({
        chunk_id: chunk.chunk_id,
        doc_path: chunk.doc_path,
        section_title: chunk.section_title,
        visibility: chunk.visibility,
        start_line: chunk.start_line,
        end_line: chunk.end_line,
        content: chunk.content,
        vector_score: cosineSimilarity(queryEmbedding, chunk.embedding),
      }))
      .sort((a, b) => b.vector_score - a.vector_score)
      .slice(0, candidateLimit);

    const terms = keywordQuery
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 2);

    const keywordHits: KeywordSearchHit[] = authorizedChunks
      .map((chunk) => {
        const haystack = `${chunk.section_title} ${chunk.content}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (haystack.includes(term)) {
            score += 1;
          }
        }
        return {
          chunk_id: chunk.chunk_id,
          doc_path: chunk.doc_path,
          section_title: chunk.section_title,
          visibility: chunk.visibility,
          start_line: chunk.start_line,
          end_line: chunk.end_line,
          content: chunk.content,
          keyword_score: terms.length > 0 ? score / terms.length : 0,
        };
      })
      .filter((hit) => hit.keyword_score > 0)
      .sort((a, b) => b.keyword_score - a.keyword_score)
      .slice(0, candidateLimit);

    return computeReciprocalRankFusion({
      vectorHits,
      keywordHits,
      topK,
    });
  }
}
