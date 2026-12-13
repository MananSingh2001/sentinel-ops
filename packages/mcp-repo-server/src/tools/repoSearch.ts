import fs from "node:fs";
import path from "node:path";
import {
  RepoSearchArgsSchema,
  RepoSearchResultSchema,
  type RepoSearchArgs,
  type RepoSearchMatch,
  type RepoSearchResult,
} from "@sentinel-ops/shared";
import {
  isBlockedSecretPath,
  resolveSafePath,
  resolveSafeRepoRoot,
  toPosixPath,
} from "../security/pathGuard.js";

export const MAX_SEARCH_MATCHES = 50;
const MAX_FILE_BYTES = 1024 * 1024; // 1 MiB cap per scanned file
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-test",
  ".next",
]);

function buildMatcher(query: string): (line: string) => boolean {
  try {
    const regex = new RegExp(query, "i");
    return (line: string) => regex.test(line);
  } catch {
    const lowerQuery = query.toLowerCase();
    return (line: string) => line.toLowerCase().includes(lowerQuery);
  }
}

function isLikelyBinary(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLength; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

export function executeRepoSearch(
  repoRoot: string,
  rawArgs: RepoSearchArgs,
): RepoSearchResult {
  const args = RepoSearchArgsSchema.parse(rawArgs);
  const realRepoRoot = resolveSafeRepoRoot(repoRoot);

  const searchBase = args.path_filter
    ? resolveSafePath(realRepoRoot, args.path_filter, {
        mustExist: true,
        allowDirectory: true,
      }).resolvedPath
    : realRepoRoot;

  const matches: RepoSearchMatch[] = [];
  const matcher = buildMatcher(args.query);
  let scannedFiles = 0;
  let truncated = false;

  const stack: string[] = [searchBase];

  while (stack.length > 0 && !truncated) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) {
      // Never follow symlinks blindly; skip links pointing outside REPO_ROOT or to blocked files
      const realTarget = fs.realpathSync(current);
      const rel = toPosixPath(path.relative(realRepoRoot, realTarget));
      if (rel.startsWith("..") || path.isAbsolute(rel) || isBlockedSecretPath(rel)) {
        continue;
      }
    }

    if (stat.isDirectory()) {
      const dirName = path.basename(current);
      if (IGNORED_DIRS.has(dirName)) {
        continue;
      }
      const entries = fs.readdirSync(current).sort().reverse();
      for (const entry of entries) {
        if (IGNORED_DIRS.has(entry)) {
          continue;
        }
        stack.push(path.join(current, entry));
      }
      continue;
    }

    if (!stat.isFile()) {
      continue;
    }

    const relPath = toPosixPath(path.relative(realRepoRoot, current));
    if (isBlockedSecretPath(relPath)) {
      continue;
    }

    if (stat.size > MAX_FILE_BYTES) {
      continue;
    }

    const buf = fs.readFileSync(current);
    if (isLikelyBinary(buf)) {
      continue;
    }

    scannedFiles += 1;
    const lines = buf.toString("utf8").split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineText = lines[idx] ?? "";
      if (matcher(lineText)) {
        matches.push({
          file_path: relPath,
          line_number: idx + 1,
          line_text: lineText.slice(0, 400),
        });
        if (matches.length >= MAX_SEARCH_MATCHES) {
          truncated = true;
          break;
        }
      }
    }
  }

  return RepoSearchResultSchema.parse({
    query: args.query,
    matches,
    truncated,
    scanned_files: scannedFiles,
  });
}
