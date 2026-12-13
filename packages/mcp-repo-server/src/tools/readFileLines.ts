import fs from "node:fs";
import {
  ReadFileLinesArgsSchema,
  ReadFileLinesResultSchema,
  type NumberedLine,
  type ReadFileLinesArgs,
  type ReadFileLinesResult,
} from "@sentinel-ops/shared";
import { resolveSafePath } from "../security/pathGuard.js";

export const MAX_LINES_PER_READ = 250;

export class LineRangeLimitError extends Error {
  constructor(requestedLines: number) {
    super(
      `Requested ${requestedLines} lines, which exceeds the hard cap of ${MAX_LINES_PER_READ} lines per call.`,
    );
    this.name = "LineRangeLimitError";
  }
}

export function executeReadFileLines(
  repoRoot: string,
  rawArgs: ReadFileLinesArgs,
): ReadFileLinesResult {
  const args = ReadFileLinesArgsSchema.parse(rawArgs);
  const requestedCount = args.end_line - args.start_line + 1;
  if (requestedCount > MAX_LINES_PER_READ) {
    throw new LineRangeLimitError(requestedCount);
  }

  const safe = resolveSafePath(repoRoot, args.file_path, {
    mustExist: true,
    allowDirectory: false,
  });

  const content = fs.readFileSync(safe.resolvedPath, "utf8");
  const allLines = content.split(/\r?\n/);
  const totalLines = allLines.length;

  const effectiveEnd = Math.min(args.end_line, totalLines);
  const lines: NumberedLine[] = [];

  for (
    let lineNumber = args.start_line;
    lineNumber <= effectiveEnd;
    lineNumber += 1
  ) {
    const text = allLines[lineNumber - 1];
    if (text !== undefined) {
      lines.push({
        line_number: lineNumber,
        text,
      });
    }
  }

  return ReadFileLinesResultSchema.parse({
    file_path: safe.relativePath,
    start_line: args.start_line,
    end_line: Math.max(args.start_line, effectiveEnd),
    total_file_lines: totalLines,
    lines,
  });
}
