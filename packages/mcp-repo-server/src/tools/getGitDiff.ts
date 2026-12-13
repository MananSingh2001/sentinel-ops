import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  GetGitDiffArgsSchema,
  GetGitDiffResultSchema,
  type GetGitDiffArgs,
  type GetGitDiffResult,
} from "@sentinel-ops/shared";
import { resolveSafeRepoRoot } from "../security/pathGuard.js";

const execFileAsync = promisify(execFile);

export const SAFE_GIT_REF_REGEX = /^[a-zA-Z0-9._\-/~^]+$/;
const MAX_DIFF_CHARS = 180_000;

export class InvalidGitRefError extends Error {
  public readonly refName: string;

  constructor(refName: string, reason: string) {
    super(`Invalid git ref "${refName}": ${reason}`);
    this.name = "InvalidGitRefError";
    this.refName = refName;
  }
}

export function validateGitRef(refName: string): string {
  if (!SAFE_GIT_REF_REGEX.test(refName)) {
    throw new InvalidGitRefError(
      refName,
      "ref contains characters outside ^[a-zA-Z0-9._\\-/~^]+$",
    );
  }
  if (refName.startsWith("-")) {
    throw new InvalidGitRefError(refName, "ref must not start with '-'");
  }
  if (refName.includes("..")) {
    throw new InvalidGitRefError(refName, "ref must not contain '..'");
  }
  return refName;
}

export async function executeGetGitDiff(
  repoRoot: string,
  rawArgs: GetGitDiffArgs,
): Promise<GetGitDiffResult> {
  const args = GetGitDiffArgsSchema.parse(rawArgs);
  const baseRef = validateGitRef(args.base_ref);
  const headRef = validateGitRef(args.head_ref);
  const realRepoRoot = resolveSafeRepoRoot(repoRoot);

  const [diffOutput, namesOutput] = await Promise.all([
    execFileAsync(
      "git",
      ["diff", "--no-ext-diff", "--unified=3", baseRef, headRef, "--"],
      {
        cwd: realRepoRoot,
        maxBuffer: 4 * 1024 * 1024,
        timeout: 15_000,
        windowsHide: true,
      },
    ),
    execFileAsync(
      "git",
      ["diff", "--name-only", baseRef, headRef, "--"],
      {
        cwd: realRepoRoot,
        maxBuffer: 512 * 1024,
        timeout: 15_000,
        windowsHide: true,
      },
    ),
  ]);

  const filesChanged = namesOutput.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const rawDiff = diffOutput.stdout;
  const truncated = rawDiff.length > MAX_DIFF_CHARS;
  const diff = truncated ? rawDiff.slice(0, MAX_DIFF_CHARS) : rawDiff;

  return GetGitDiffResultSchema.parse({
    base_ref: baseRef,
    head_ref: headRef,
    files_changed: filesChanged,
    diff,
    truncated,
  });
}
