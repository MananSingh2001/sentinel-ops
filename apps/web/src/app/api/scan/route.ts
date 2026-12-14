import { NextResponse } from "next/server";
import {
  InvalidGitHubRepoUrlError,
  RepoScanRequestSchema,
} from "@sentinel-ops/shared";
import { GitHubScanError, scanPublicGitHubRepo } from "@/lib/githubScanner";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsedRequest = RepoScanRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    return NextResponse.json(
      {
        error: "Invalid repository scan request.",
        issues: parsedRequest.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const bundle = await scanPublicGitHubRepo(parsedRequest.data);
    return NextResponse.json(bundle, { status: 200 });
  } catch (err) {
    if (err instanceof InvalidGitHubRepoUrlError) {
      return NextResponse.json(
        { error: err.message, code: "INVALID_REPO_URL" },
        { status: 400 },
      );
    }
    if (err instanceof GitHubScanError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unexpected error while scanning repository.",
        code: "INTERNAL_SCAN_ERROR",
      },
      { status: 500 },
    );
  }
}
