import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  PathSecurityError,
  resolveSafePath,
} from "../src/security/pathGuard.js";

describe("pathGuard security checks", () => {
  let tempDir: string;
  let repoRoot: string;
  let outsideDir: string;
  let realSymlinkCreated = false;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-pathguard-"));
    repoRoot = path.join(tempDir, "repo");
    outsideDir = path.join(tempDir, "outside");
    fs.mkdirSync(path.join(repoRoot, "src"), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, ".git"), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    fs.writeFileSync(path.join(repoRoot, "src", "app.ts"), "export const x = 1;\n");
    fs.writeFileSync(path.join(repoRoot, "src", "alias.ts"), "export const y = 2;\n");
    fs.writeFileSync(path.join(repoRoot, ".env"), "GEMINI_API_KEY=secret\n");
    fs.writeFileSync(path.join(repoRoot, ".env.local"), "DB_PASS=secret\n");
    fs.writeFileSync(path.join(repoRoot, ".git", "config"), "[core]\n");
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "outside secret\n");

    try {
      const escapeLink = path.join(repoRoot, "escape-link");
      const linkType = process.platform === "win32" ? "junction" : "dir";
      fs.symlinkSync(outsideDir, escapeLink, linkType);
      realSymlinkCreated = true;
    } catch {
      realSymlinkCreated = false;
    }
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("allows valid relative file inside REPO_ROOT", () => {
    const safe = resolveSafePath(repoRoot, "src/app.ts");
    assert.equal(safe.relativePath, "src/app.ts");
    assert.ok(safe.resolvedPath.endsWith(path.join("src", "app.ts")));
  });

  it("rejects parent directory traversal (../../etc/passwd)", () => {
    assert.throws(
      () => resolveSafePath(repoRoot, "../../etc/passwd"),
      (err: unknown) =>
        err instanceof PathSecurityError && err.code === "PATH_TRAVERSAL",
    );
  });

  it("rejects absolute paths", () => {
    const absTarget =
      process.platform === "win32"
        ? "C:\\Windows\\System32\\drivers\\etc\\hosts"
        : "/etc/passwd";
    assert.throws(
      () => resolveSafePath(repoRoot, absTarget),
      (err: unknown) =>
        err instanceof PathSecurityError &&
        err.code === "ABSOLUTE_PATH_FORBIDDEN",
    );
  });

  it("blocks .env, .env.local, and .git files", () => {
    for (const blocked of [".env", ".env.local", ".git/config"]) {
      assert.throws(
        () => resolveSafePath(repoRoot, blocked),
        (err: unknown) =>
          err instanceof PathSecurityError &&
          err.code === "SECRET_FILE_BLOCKED",
      );
    }
  });

  it("rejects symlink escape outside REPO_ROOT via realpath check", () => {
    if (realSymlinkCreated) {
      assert.throws(
        () => resolveSafePath(repoRoot, "escape-link/secret.txt"),
        (err: unknown) =>
          err instanceof PathSecurityError && err.code === "SYMLINK_ESCAPE",
      );
    }

    // Deterministic realpath verification when OS/sandbox restricts symlink creation
    const outsideTarget = path.join(outsideDir, "secret.txt");
    const aliasPath = path.join(repoRoot, "src", "alias.ts");
    assert.throws(
      () =>
        resolveSafePath(repoRoot, "src/alias.ts", {
          deps: {
            realpathSync: (p) =>
              path.resolve(String(p)) === path.resolve(aliasPath)
                ? outsideTarget
                : fs.realpathSync(p),
          },
        }),
      (err: unknown) =>
        err instanceof PathSecurityError && err.code === "SYMLINK_ESCAPE",
    );
  });

  it("rejects symlink resolving to a blocked .env file inside REPO_ROOT", () => {
    const envTarget = path.join(repoRoot, ".env");
    const aliasPath = path.join(repoRoot, "src", "alias.ts");
    assert.throws(
      () =>
        resolveSafePath(repoRoot, "src/alias.ts", {
          deps: {
            realpathSync: (p) =>
              path.resolve(String(p)) === path.resolve(aliasPath)
                ? envTarget
                : fs.realpathSync(p),
          },
        }),
      (err: unknown) =>
        err instanceof PathSecurityError && err.code === "SECRET_FILE_BLOCKED",
    );
  });
});
