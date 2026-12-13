import fs from "node:fs";
import { resolveSafePath } from "@sentinel-ops/mcp-repo-server";
import type {
  CodeCitation,
  RootCauseAnalysisOutput,
} from "@sentinel-ops/shared";

export interface StrippedCitationRecord {
  findingId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  reason: string;
}

export interface CitationVerificationSummary {
  sanitizedOutput: RootCauseAnalysisOutput;
  verifiedCitationsCount: number;
  hallucinatedCitationsCaught: number;
  strippedCitations: StrippedCitationRecord[];
}

/**
 * Code-level deterministic invariant check:
 * verifies every cited filePath exists inside REPO_ROOT and startLine..endLine
 * are within the file's actual line count. Invalid citations are stripped and
 * flagged as hallucinated_citation_caught.
 */
export function verifyFindingsCitations(
  repoRoot: string,
  output: RootCauseAnalysisOutput,
): CitationVerificationSummary {
  let verifiedCitationsCount = 0;
  let hallucinatedCitationsCaught = 0;
  const strippedCitations: StrippedCitationRecord[] = [];
  const lineCountCache = new Map<string, number>();

  const verifiedFindings = output.findings.map((finding) => {
    const validCitations: CodeCitation[] = [];

    for (const citation of finding.codeCitations) {
      try {
        const safe = resolveSafePath(repoRoot, citation.filePath, {
          mustExist: true,
          allowDirectory: false,
        });

        let totalLines = lineCountCache.get(safe.resolvedPath);
        if (totalLines === undefined) {
          const content = fs.readFileSync(safe.resolvedPath, "utf8");
          totalLines = content.split(/\r?\n/).length;
          lineCountCache.set(safe.resolvedPath, totalLines);
        }

        if (citation.startLine < 1 || citation.endLine > totalLines) {
          hallucinatedCitationsCaught += 1;
          strippedCitations.push({
            findingId: finding.id,
            filePath: citation.filePath,
            startLine: citation.startLine,
            endLine: citation.endLine,
            reason: `Line range ${citation.startLine}-${citation.endLine} out of bounds (file has ${totalLines} lines).`,
          });
          continue;
        }

        verifiedCitationsCount += 1;
        validCitations.push({
          ...citation,
          filePath: safe.relativePath,
          verified: true,
          verificationNote: `Verified against workspace (${totalLines} lines).`,
        });
      } catch (err) {
        hallucinatedCitationsCaught += 1;
        strippedCitations.push({
          findingId: finding.id,
          filePath: citation.filePath,
          startLine: citation.startLine,
          endLine: citation.endLine,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      ...finding,
      codeCitations: validCitations,
    };
  });

  return {
    sanitizedOutput: {
      ...output,
      findings: verifiedFindings,
    },
    verifiedCitationsCount,
    hallucinatedCitationsCaught,
    strippedCitations,
  };
}
