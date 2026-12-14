import path from "node:path";
import fs from "node:fs";

export function readPublicReport(baseDir: string, fileName: string): string {
  // Buggy: path.join without containment check allows ../../ traversal
  const fullPath = path.join(baseDir, fileName);
  return fs.readFileSync(fullPath, "utf8");
}
