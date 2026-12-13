import fs from "node:fs";
import path from "node:path";

export type PathSecurityErrorCode =
  | "INVALID_REPO_ROOT"
  | "INVALID_PATH"
  | "ABSOLUTE_PATH_FORBIDDEN"
  | "PATH_TRAVERSAL"
  | "SYMLINK_ESCAPE"
  | "SECRET_FILE_BLOCKED"
  | "FILE_NOT_FOUND";

export class PathSecurityError extends Error {
  public readonly code: PathSecurityErrorCode;
  public readonly requestedPath: string;

  constructor(
    code: PathSecurityErrorCode,
    message: string,
    requestedPath: string,
  ) {
    super(message);
    this.name = "PathSecurityError";
    this.code = code;
    this.requestedPath = requestedPath;
  }
}

export interface SafeResolvedPath {
  realRepoRoot: string;
  resolvedPath: string;
  relativePath: string;
}

export interface PathGuardDeps {
  realpathSync?: (p: fs.PathLike) => string;
}

export function resolveSafeRepoRoot(
  repoRoot: string,
  deps: PathGuardDeps = {},
): string {
  const realpath = deps.realpathSync ?? fs.realpathSync;
  if (!repoRoot || repoRoot.includes("\0")) {
    throw new PathSecurityError(
      "INVALID_REPO_ROOT",
      "REPO_ROOT must be a non-empty valid directory path.",
      repoRoot,
    );
  }
  const resolved = path.resolve(repoRoot);
  if (!fs.existsSync(resolved)) {
    throw new PathSecurityError(
      "INVALID_REPO_ROOT",
      `REPO_ROOT does not exist: ${resolved}`,
      repoRoot,
    );
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new PathSecurityError(
      "INVALID_REPO_ROOT",
      `REPO_ROOT is not a directory: ${resolved}`,
      repoRoot,
    );
  }
  return realpath(resolved);
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

export function isWithinRoot(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function isBlockedSecretPath(relativePosixPath: string): boolean {
  const segments = relativePosixPath
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");

  for (const segment of segments) {
    const lower = segment.toLowerCase();
    if (lower === ".git") {
      return true;
    }
    if (lower === ".env" || lower.startsWith(".env.")) {
      return true;
    }
    if (
      lower === "id_rsa" ||
      lower === "id_ed25519" ||
      lower.endsWith(".pem") ||
      lower.endsWith(".key")
    ) {
      return true;
    }
  }
  return false;
}

function findNearestExistingAncestor(targetPath: string): string {
  let current = targetPath;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return current;
}

export function resolveSafePath(
  repoRoot: string,
  requestedPath: string,
  options: {
    mustExist?: boolean;
    allowDirectory?: boolean;
    deps?: PathGuardDeps;
  } = {},
): SafeResolvedPath {
  const { mustExist = true, allowDirectory = false, deps = {} } = options;
  const realpath = deps.realpathSync ?? fs.realpathSync;

  if (!requestedPath || requestedPath.trim().length === 0) {
    throw new PathSecurityError(
      "INVALID_PATH",
      "Requested path must be a non-empty relative path.",
      requestedPath,
    );
  }

  if (requestedPath.includes("\0")) {
    throw new PathSecurityError(
      "INVALID_PATH",
      "Requested path contains null bytes.",
      requestedPath,
    );
  }

  if (
    path.isAbsolute(requestedPath) ||
    /^[a-zA-Z]:/.test(requestedPath) ||
    requestedPath.startsWith("\\\\")
  ) {
    throw new PathSecurityError(
      "ABSOLUTE_PATH_FORBIDDEN",
      `Absolute paths are forbidden: ${requestedPath}`,
      requestedPath,
    );
  }

  const realRepoRoot = resolveSafeRepoRoot(repoRoot, deps);
  const candidate = path.resolve(realRepoRoot, requestedPath);

  if (!isWithinRoot(realRepoRoot, candidate)) {
    throw new PathSecurityError(
      "PATH_TRAVERSAL",
      `Path escapes REPO_ROOT: ${requestedPath}`,
      requestedPath,
    );
  }

  const lexicalRelative = toPosixPath(path.relative(realRepoRoot, candidate));
  if (isBlockedSecretPath(lexicalRelative)) {
    throw new PathSecurityError(
      "SECRET_FILE_BLOCKED",
      `Access to protected secret or git metadata path is blocked: ${requestedPath}`,
      requestedPath,
    );
  }

  if (fs.existsSync(candidate)) {
    const realTarget = realpath(candidate);
    if (!isWithinRoot(realRepoRoot, realTarget)) {
      throw new PathSecurityError(
        "SYMLINK_ESCAPE",
        `Symlink target escapes REPO_ROOT: ${requestedPath}`,
        requestedPath,
      );
    }

    const realRelative = toPosixPath(path.relative(realRepoRoot, realTarget));
    if (isBlockedSecretPath(realRelative)) {
      throw new PathSecurityError(
        "SECRET_FILE_BLOCKED",
        `Symlink resolves to a protected secret or git path: ${requestedPath}`,
        requestedPath,
      );
    }

    const stat = fs.statSync(realTarget);
    if (!allowDirectory && stat.isDirectory()) {
      throw new PathSecurityError(
        "INVALID_PATH",
        `Expected a file but found a directory: ${requestedPath}`,
        requestedPath,
      );
    }

    return {
      realRepoRoot,
      resolvedPath: realTarget,
      relativePath: realRelative || ".",
    };
  }

  if (mustExist) {
    throw new PathSecurityError(
      "FILE_NOT_FOUND",
      `Target path does not exist inside REPO_ROOT: ${requestedPath}`,
      requestedPath,
    );
  }

  const existingAncestor = findNearestExistingAncestor(candidate);
  const realAncestor = realpath(existingAncestor);
  if (!isWithinRoot(realRepoRoot, realAncestor)) {
    throw new PathSecurityError(
      "SYMLINK_ESCAPE",
      `Parent symlink escapes REPO_ROOT: ${requestedPath}`,
      requestedPath,
    );
  }

  return {
    realRepoRoot,
    resolvedPath: candidate,
    relativePath: lexicalRelative || ".",
  };
}
