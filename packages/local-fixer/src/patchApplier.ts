import fs from "node:fs";
import path from "node:path";
import { resolveSafePath } from "@sentinel-ops/mcp-repo-server";

export class PatchApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatchApplyError";
  }
}

interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: Array<{ op: " " | "-" | "+"; text: string }>;
}

export interface AppliedPatchResult {
  filePath: string;
  resolvedPath: string;
  hunksApplied: number;
  linesAdded: number;
  linesRemoved: number;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

export function parseUnifiedDiff(unifiedDiff: string): DiffHunk[] {
  const rawLines = unifiedDiff.replace(/\r\n/g, "\n").split("\n");
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;

  for (const line of rawLines) {
    if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("diff ")) {
      continue;
    }

    const header = HUNK_HEADER_RE.exec(line);
    if (header) {
      if (current) {
        hunks.push(current);
      }
      current = {
        oldStart: Number(header[1]),
        oldCount: header[2] !== undefined ? Number(header[2]) : 1,
        newStart: Number(header[3]),
        newCount: header[4] !== undefined ? Number(header[4]) : 1,
        lines: [],
      };
      continue;
    }

    if (!current) {
      continue;
    }

    if (line === "\\ No newline at end of file") {
      continue;
    }

    const prefix = line[0];
    if (prefix === " " || prefix === "-" || prefix === "+") {
      current.lines.push({ op: prefix, text: line.slice(1) });
    }
  }

  if (current) {
    hunks.push(current);
  }

  if (hunks.length === 0) {
    throw new PatchApplyError(
      "Unified diff contains no valid @@ hunk headers to apply.",
    );
  }

  return hunks;
}

/**
 * Applies a unified diff to a file strictly inside REPO_ROOT.
 * Must ONLY be invoked after explicit human approval (status === "APPROVED").
 * Never invokes git add/commit/push.
 */
export function applyUnifiedDiffSafely(
  repoRoot: string,
  relativeFilePath: string,
  unifiedDiff: string,
): AppliedPatchResult {
  const guarded = resolveSafePath(repoRoot, relativeFilePath);
  const originalRaw = fs.readFileSync(guarded.resolvedPath, "utf8");
  const eol = originalRaw.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = originalRaw.endsWith("\n");
  const lines = originalRaw.replace(/\r\n/g, "\n").split("\n");
  if (hadTrailingNewline && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const hunks = parseUnifiedDiff(unifiedDiff);
  let lineOffset = 0;
  let linesAdded = 0;
  let linesRemoved = 0;

  for (const hunk of hunks) {
    const startIdx = Math.max(0, hunk.oldStart - 1 + lineOffset);
    let cursor = startIdx;
    const replacement: string[] = [];

    for (const entry of hunk.lines) {
      if (entry.op === " ") {
        const actual = lines[cursor];
        if (actual !== entry.text) {
          throw new PatchApplyError(
            `Hunk context mismatch at ${guarded.relativePath}:${cursor + 1}. Expected "${entry.text}", found "${actual ?? "<EOF>"}".`,
          );
        }
        replacement.push(entry.text);
        cursor += 1;
      } else if (entry.op === "-") {
        const actual = lines[cursor];
        if (actual !== entry.text) {
          throw new PatchApplyError(
            `Hunk deletion mismatch at ${guarded.relativePath}:${cursor + 1}. Expected "${entry.text}", found "${actual ?? "<EOF>"}".`,
          );
        }
        cursor += 1;
        linesRemoved += 1;
      } else {
        replacement.push(entry.text);
        linesAdded += 1;
      }
    }

    const deleteCount = cursor - startIdx;
    lines.splice(startIdx, deleteCount, ...replacement);
    lineOffset += replacement.length - deleteCount;
  }

  const nextContent =
    lines.join(eol) + (hadTrailingNewline || lines.length > 0 ? eol : "");
  const dir = path.dirname(guarded.resolvedPath);
  const tmpFile = path.join(dir, `.sentinel-patch-${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tmpFile, nextContent, "utf8");
  fs.renameSync(tmpFile, guarded.resolvedPath);

  return {
    filePath: guarded.relativePath,
    resolvedPath: guarded.resolvedPath,
    hunksApplied: hunks.length,
    linesAdded,
    linesRemoved,
  };
}
