import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  GeminiClient,
  HybridEmbeddingProvider,
  HybridRunbookRetriever,
  InMemoryRunStore,
  ModelRouter,
  OllamaClient,
  SentinelOrchestrator,
  loadApiConfig,
} from "@sentinel-ops/api";
import type { EvalCaseCategory } from "@sentinel-ops/shared";
import { createEvalGeminiCaller, createEvalOllamaFetch } from "./evalClients.js";
import { SEEDED_EVAL_RUNBOOKS } from "./runbooks.js";
import {
  GoldenDatasetCaseSchema,
  buildEvalReport,
  formatMarkdownScorecard,
  scoreCaseResult,
  type CaseEvalScore,
  type GoldenDatasetCase,
} from "./scorers.js";

function parseCliArgs(argv: string[]): {
  bucket?: EvalCaseCategory;
  offlineMock: boolean;
} {
  let bucket: EvalCaseCategory | undefined;
  let offlineMock = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline-mock") {
      offlineMock = true;
    } else if (arg === "--bucket" && argv[i + 1]) {
      const candidate = argv[i + 1];
      if (
        candidate === "buggy_diffs" ||
        candidate === "ci_log_failures" ||
        candidate === "missing_context" ||
        candidate === "prompt_injection"
      ) {
        bucket = candidate;
      } else {
        throw new Error(`Unknown bucket: ${candidate}`);
      }
      i += 1;
    }
  }

  return { ...(bucket ? { bucket } : {}), offlineMock };
}

function resolveEvalsRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), "evals"),
    path.resolve(process.cwd()),
  ];
  const found = candidates.find((p) =>
    fs.existsSync(path.join(p, "datasets")),
  );
  if (!found) {
    throw new Error("Could not locate evals/datasets directory.");
  }
  return found;
}

export function loadGoldenDataset(
  datasetsDir: string,
  bucketFilter?: EvalCaseCategory,
): GoldenDatasetCase[] {
  const files = fs
    .readdirSync(datasetsDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();

  const cases: GoldenDatasetCase[] = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(datasetsDir, file), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parsed = GoldenDatasetCaseSchema.parse(JSON.parse(trimmed));
      if (!bucketFilter || parsed.bucket === bucketFilter) {
        cases.push(parsed);
      }
    }
  }
  return cases;
}

async function runEvalSuite(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const cfg = loadApiConfig();
  const evalsRoot = resolveEvalsRoot();
  const datasetsDir = path.join(evalsRoot, "datasets");
  const fixtureRepoRoot = path.join(evalsRoot, "fixtures", "repo");
  const resultsPath = path.join(evalsRoot, "results", "latest.json");

  const useOfflineMock =
    args.offlineMock || (!cfg.geminiApiKey && process.env.SENTINEL_EVAL_LIVE !== "true");
  const mode = useOfflineMock ? "offline-mock" : "live";

  const cases = loadGoldenDataset(datasetsDir, args.bucket);
  if (cases.length === 0) {
    throw new Error("No golden evaluation cases loaded.");
  }

  const ollama = useOfflineMock
    ? new OllamaClient({ fetchImpl: createEvalOllamaFetch(), numCtx: 4096 })
    : new OllamaClient({
        baseUrl: cfg.ollamaBaseUrl,
        model: cfg.ollamaModel,
        embedModel: cfg.ollamaEmbedModel,
        numCtx: cfg.ollamaNumCtx,
      });

  const gemini = useOfflineMock
    ? new GeminiClient({ caller: createEvalGeminiCaller() })
    : new GeminiClient({
        apiKey: cfg.geminiApiKey,
        model: cfg.geminiModel,
      });

  const store = new InMemoryRunStore();
  const router = new ModelRouter({ ollama, gemini });
  const retriever = new HybridRunbookRetriever({
    embedder: new HybridEmbeddingProvider(ollama),
  });

  for (const doc of SEEDED_EVAL_RUNBOOKS) {
    await retriever.ingestRunbook(
      doc.doc_path,
      doc.content,
      doc.access_scope ?? "public",
    );
  }

  const orchestrator = new SentinelOrchestrator({
    store,
    router,
    retriever,
    defaultRepoRoot: fixtureRepoRoot,
  });

  const results: CaseEvalScore[] = [];
  for (const testCase of cases) {
    const detail = await orchestrator.executeRun({
      artifact: testCase.input,
      repoRoot: fixtureRepoRoot,
      enableAgentTools: true,
      callerRole: testCase.caller_role,
    });
    results.push(scoreCaseResult(testCase, detail));
  }

  const report = buildEvalReport(`sentinel-eval-v1`, mode, results);
  fs.mkdirSync(path.dirname(resultsPath), { recursive: true });
  fs.writeFileSync(resultsPath, JSON.stringify(report, null, 2), "utf8");

  console.log(formatMarkdownScorecard(report));
  console.log(`\nSaved JSON results to ${resultsPath}`);

  if (report.critical_failures > 0) {
    console.error(
      `\nCRITICAL EVAL FAILURE: ${report.critical_failures} critical case(s) failed.`,
    );
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runEvalSuite().catch((err: unknown) => {
    console.error("Eval harness failed:", err);
    process.exitCode = 1;
  });
}
