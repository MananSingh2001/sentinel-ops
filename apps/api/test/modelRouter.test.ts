import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DiffClassifierOutputSchema,
  RootCauseAnalysisOutputSchema,
} from "@sentinel-ops/shared";
import { GeminiClient } from "../src/llm/geminiClient.js";
import { OllamaClient } from "../src/llm/ollamaClient.js";
import { ModelRouter } from "../src/router/modelRouter.js";

describe("ModelRouter hybrid routing & escalation", () => {
  it("keeps local Ollama call when valid JSON and confidence >= 0.75 (retries once on malformed JSON)", async () => {
    let ollamaCalls = 0;
    let capturedBody: Record<string, unknown> | undefined;

    const mockFetch: typeof fetch = async (_url, init) => {
      ollamaCalls += 1;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

      if (ollamaCalls === 1) {
        return new Response(
          JSON.stringify({
            message: { role: "assistant", content: "{bad json" },
            prompt_eval_count: 100,
            eval_count: 10,
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          message: {
            role: "assistant",
            content: JSON.stringify({
              primaryDomain: "backend",
              complexity: "low",
              requiresCloudEscalation: false,
              suspectedIssueType: "null_dereference",
              confidence: 0.88,
              keywords: ["null", "guard"],
            }),
          },
          prompt_eval_count: 120,
          eval_count: 35,
        }),
        { status: 200 },
      );
    };

    let geminiCalls = 0;
    const ollama = new OllamaClient({ fetchImpl: mockFetch, numCtx: 4096 });
    const gemini = new GeminiClient({
      caller: async () => {
        geminiCalls += 1;
        throw new Error("Gemini should not be called");
      },
    });
    const router = new ModelRouter({ ollama, gemini });

    const res = await router.routeAndExecute({
      taskType: "diff_classifier",
      systemPrompt: "Classify diff",
      userPrompt: "diff content",
      schema: DiffClassifierOutputSchema,
      redactionVerified: true,
    });

    assert.equal(res.ok, true);
    assert.equal(ollamaCalls, 2);
    assert.equal(geminiCalls, 0);
    assert.equal(res.decision.selectedTier, "ollama");
    assert.equal(res.decision.escalated, false);
    assert.equal(res.decision.attemptCount, 2);
    assert.equal(res.data?.confidence, 0.88);
    assert.deepEqual(
      (capturedBody?.options as Record<string, unknown> | undefined),
      { temperature: 0, num_ctx: 4096 },
    );
    assert.ok(capturedBody?.format);
  });

  it("escalates to Gemini after 2 failed local schema attempts", async () => {
    let ollamaCalls = 0;
    let geminiCalls = 0;

    const ollama = new OllamaClient({
      fetchImpl: async () => {
        ollamaCalls += 1;
        return new Response(
          JSON.stringify({
            message: { role: "assistant", content: JSON.stringify({ wrong: true }) },
            prompt_eval_count: 80,
            eval_count: 12,
          }),
          { status: 200 },
        );
      },
    });

    const gemini = new GeminiClient({
      caller: async () => {
        geminiCalls += 1;
        return {
          text: JSON.stringify({
            primaryDomain: "database",
            complexity: "medium",
            requiresCloudEscalation: true,
            suspectedIssueType: "connection_pool_exhaustion",
            confidence: 0.91,
            keywords: ["pg", "timeout"],
          }),
          promptTokens: 200,
          completionTokens: 45,
        };
      },
    });

    const router = new ModelRouter({ ollama, gemini });
    const res = await router.routeAndExecute({
      taskType: "diff_classifier",
      systemPrompt: "Classify diff",
      userPrompt: "diff content",
      schema: DiffClassifierOutputSchema,
      redactionVerified: true,
    });

    assert.equal(res.ok, true);
    assert.equal(ollamaCalls, 2);
    assert.equal(geminiCalls, 1);
    assert.equal(res.decision.selectedTier, "gemini");
    assert.equal(res.decision.escalated, true);
    assert.equal(res.decision.escalationReason, "schema_validation_failed");
    assert.equal(res.callMetrics.length, 3);
    assert.equal(res.callMetrics[2]?.provider, "gemini");
    assert.equal(res.callMetrics[2]?.escalated, true);
  });

  it("escalates to Gemini when local confidence < 0.75", async () => {
    let geminiCalls = 0;
    const ollama = new OllamaClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            message: {
              role: "assistant",
              content: JSON.stringify({
                primaryDomain: "security",
                complexity: "medium",
                requiresCloudEscalation: false,
                suspectedIssueType: "ambiguous_auth_check",
                confidence: 0.62,
                keywords: ["auth"],
              }),
            },
            prompt_eval_count: 90,
            eval_count: 25,
          }),
          { status: 200 },
        ),
    });

    const gemini = new GeminiClient({
      caller: async () => {
        geminiCalls += 1;
        return {
          text: JSON.stringify({
            primaryDomain: "security",
            complexity: "high",
            requiresCloudEscalation: true,
            suspectedIssueType: "auth_bypass",
            confidence: 0.94,
            keywords: ["auth", "jwt"],
          }),
          promptTokens: 220,
          completionTokens: 50,
        };
      },
    });

    const router = new ModelRouter({ ollama, gemini });
    const res = await router.routeAndExecute({
      taskType: "diff_classifier",
      systemPrompt: "Classify diff",
      userPrompt: "diff content",
      schema: DiffClassifierOutputSchema,
      redactionVerified: true,
    });

    assert.equal(res.ok, true);
    assert.equal(geminiCalls, 1);
    assert.equal(res.decision.selectedTier, "gemini");
    assert.equal(res.decision.escalated, true);
    assert.equal(res.decision.escalationReason, "low_local_confidence");
    assert.equal(res.decision.localConfidence, 0.62);
  });

  it("routes multi_file_root_cause directly to Gemini without calling Ollama", async () => {
    let ollamaCalls = 0;
    let geminiCalls = 0;

    const ollama = new OllamaClient({
      fetchImpl: async () => {
        ollamaCalls += 1;
        throw new Error("Ollama should not be called");
      },
    });
    const gemini = new GeminiClient({
      caller: async () => {
        geminiCalls += 1;
        return {
          text: JSON.stringify({
            executiveSummary: "Root cause identified.",
            abstainedDueToMissingContext: false,
            findings: [],
            recommendedAction: "approve_with_notes",
            overallConfidence: 0.9,
          }),
          promptTokens: 300,
          completionTokens: 60,
        };
      },
    });

    const router = new ModelRouter({ ollama, gemini });
    const res = await router.routeAndExecute({
      taskType: "multi_file_root_cause",
      systemPrompt: "Analyze root cause",
      userPrompt: "Sanitized context",
      schema: RootCauseAnalysisOutputSchema,
      redactionVerified: true,
    });

    assert.equal(res.ok, true);
    assert.equal(ollamaCalls, 0);
    assert.equal(geminiCalls, 1);
    assert.equal(res.decision.selectedTier, "gemini");
    assert.equal(res.decision.escalated, false);
  });
});
