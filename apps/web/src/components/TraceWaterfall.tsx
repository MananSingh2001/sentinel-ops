"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { RunDetailResponse, TraceStepRecord } from "@sentinel-ops/shared";
import {
  AlertOctagon,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  FileWarning,
  Lock,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { getRunDetail, getRunStreamUrl } from "@/lib/api";
import {
  finalizeDemoReplayRun,
  getDemoReplayTemplate,
} from "@/lib/demoStore";

export function TraceWaterfall({ detail: initialDetail }: { detail: RunDetailResponse }) {
  const [detail, setDetail] = useState<RunDetailResponse>(initialDetail);
  const [streaming, setStreaming] = useState(
    initialDetail.run.status === "running",
  );
  const { run, steps } = detail;
  const [expandedChunks, setExpandedChunks] = useState(true);
  const [expandedPayloads, setExpandedPayloads] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setDetail(initialDetail);
    setStreaming(initialDetail.run.status === "running");
  }, [initialDetail]);

  useEffect(() => {
    if (detail.run.status !== "running") {
      return;
    }

    // Demo replay mode: stream pre-recorded steps progressively like live SSE
    if (detail.run.run_id.startsWith("demo-")) {
      const template = getDemoReplayTemplate(detail.run.run_id);
      if (!template) {
        return;
      }
      setStreaming(true);
      let index = 0;
      const timer = setInterval(() => {
        const nextStep = template.steps[index];
        if (nextStep) {
          index += 1;
          setDetail((prev) => ({
            ...prev,
            steps: prev.steps.some((s) => s.step_id === nextStep.step_id)
              ? prev.steps
              : [...prev.steps, nextStep],
          }));
        } else {
          clearInterval(timer);
          setStreaming(false);
          const finished = finalizeDemoReplayRun(detail.run.run_id);
          if (finished) {
            setDetail(finished);
          }
        }
      }, 280);
      return () => clearInterval(timer);
    }

    const source = new EventSource(getRunStreamUrl(detail.run.run_id));
    setStreaming(true);

    source.addEventListener("trace_step", (ev) => {
      try {
        const incoming = JSON.parse((ev as MessageEvent<string>).data) as TraceStepRecord;
        setDetail((prev) => {
          if (prev.steps.some((s) => s.step_id === incoming.step_id)) {
            return prev;
          }
          return {
            ...prev,
            steps: [...prev.steps, incoming],
          };
        });
      } catch {
        // Ignore malformed SSE frame
      }
    });

    source.addEventListener("done", () => {
      setStreaming(false);
      source.close();
      void getRunDetail(detail.run.run_id)
        .then((fresh) => setDetail(fresh))
        .catch(() => undefined);
    });

    source.onerror = () => {
      setStreaming(false);
      source.close();
    };

    return () => {
      source.close();
    };
  }, [detail.run.run_id, detail.run.status]);

  function togglePayload(stepId: string) {
    setExpandedPayloads((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/workbench"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Workbench
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-white">
              Execution Trace Waterfall
            </h1>
            <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-slate-300">
              {run.run_id}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {streaming && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono font-semibold text-emerald-300">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              Streaming Live (SSE)
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono font-semibold ${
              run.routing_tier === "ollama"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-sky-500/30 bg-sky-500/10 text-sky-300"
            }`}
          >
            {run.routing_tier === "ollama" ? (
              <Cpu className="h-3.5 w-3.5" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {run.routing_tier === "ollama"
              ? "Local Ollama (llama3.2:3b)"
              : "Cloud Gemini"}
            {run.escalated && run.escalation_reason
              ? ` • Escalated (${run.escalation_reason})`
              : ""}
          </span>

          {run.total_latency_ms !== undefined && (
            <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-slate-300">
              {run.total_latency_ms} ms
            </span>
          )}

          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300">
            Saved ${run.cost.savingsUsd.toFixed(6)}
          </span>
        </div>
      </div>

      {/* Top Summary Strip: Redaction + Invariant + Prompt Injection */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Secret &amp; PII Redaction
            </span>
            <Lock className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">
              {run.redaction_report.totalMatches}
            </span>
            <span className="text-xs text-slate-400">secrets/PII masked</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {run.redaction_report.matches.length === 0 ? (
              <span className="font-mono text-[11px] text-slate-500">
                No secrets detected
              </span>
            ) : (
              run.redaction_report.matches.map((m) => (
                <span
                  key={m.category}
                  className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[11px] text-amber-300"
                >
                  {m.category}: {m.count}
                </span>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Citation Invariant Guard
            </span>
            {run.hallucinated_citations_caught > 0 ? (
              <FileWarning className="h-4 w-4 text-amber-400" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">
              {run.hallucinated_citations_caught}
            </span>
            <span className="text-xs text-slate-400">
              hallucinated citations stripped
            </span>
          </div>
          <p className="mt-2 font-mono text-[11px] text-slate-400">
            Verified against REPO_ROOT filesystem lines
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1624] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Injection &amp; Approval Gate
            </span>
            <ShieldAlert
              className={`h-4 w-4 ${
                run.redaction_report.promptInjectionDetected
                  ? "text-rose-400"
                  : "text-slate-400"
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-sm font-semibold text-white">
              {run.redaction_report.promptInjectionDetected
                ? "Prompt Injection Blocked"
                : "No Injection Detected"}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {run.redaction_report.injectionSignals.map((sig) => (
              <span
                key={sig}
                className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[11px] text-rose-300"
              >
                {sig}
              </span>
            ))}
            {run.proposals.length > 0 && (
              <Link
                href="/approvals"
                className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                {run.proposals.length} Patch Proposal(s) &rarr;
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Expandable Hybrid Retrieval (RRF) Chunks */}
      <section className="rounded-xl border border-slate-800 bg-[#0f1624] p-4">
        <button
          type="button"
          onClick={() => setExpandedChunks((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Hybrid Retrieval (RRF) Context ({run.retrieved_chunks.length} chunks)
            </h2>
          </div>
          {expandedChunks ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {expandedChunks && (
          <div className="mt-3 space-y-2">
            {run.retrieved_chunks.length === 0 ? (
              <p className="font-mono text-xs text-slate-500">
                No runbook chunks matched (abstain guardrail active if context missing).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 font-mono text-[11px] text-slate-400">
                      <th className="py-2 pr-3">Chunk ID</th>
                      <th className="py-2 pr-3">Document &amp; Section</th>
                      <th className="py-2 pr-3">Scope</th>
                      <th className="py-2 pr-3">Vector Rank</th>
                      <th className="py-2 pr-3">Keyword Rank</th>
                      <th className="py-2">RRF Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {run.retrieved_chunks.map((chunk) => (
                      <tr key={chunk.chunk_id} className="align-top">
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-300">
                          {chunk.chunk_id.slice(0, 12)}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="font-mono text-slate-200">
                            {chunk.doc_path}{" "}
                            <span className="text-slate-500">
                              (L{chunk.start_line}-{chunk.end_line})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {chunk.section_title}
                          </div>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-300">
                          {chunk.access_scope}
                        </td>
                        <td className="py-2 pr-3 font-mono text-sky-300">
                          {chunk.vector_rank ?? "-"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-emerald-300">
                          {chunk.keyword_rank ?? "-"}
                        </td>
                        <td className="py-2 font-mono font-semibold text-amber-300">
                          {chunk.rrf_score.toFixed(5)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step-by-Step Trace Waterfall */}
      <section className="rounded-xl border border-slate-800 bg-[#0f1624] p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-100">
          Step-by-Step Execution Timeline ({steps.length} events)
        </h2>

        <div className="space-y-3 border-l-2 border-slate-800 pl-4">
          {steps.map((step) => {
            const isExpanded = Boolean(expandedPayloads[step.step_id]);
            const isHallucination =
              step.event_type === "hallucinated_citation_caught";
            const isEscalation = step.event_type === "escalation_triggered";
            const isTool = step.stage === "mcp_tool";

            return (
              <div
                key={step.step_id}
                className={`rounded-lg border p-3.5 ${
                  isHallucination
                    ? "border-amber-500/40 bg-amber-500/10"
                    : isEscalation
                      ? "border-sky-500/40 bg-sky-500/10"
                      : "border-slate-800 bg-slate-950/70"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StepIcon step={step} />
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-200">
                      {step.stage}
                    </span>
                    <span className="font-mono text-xs text-slate-100">
                      {step.event_type}
                    </span>
                    {step.task_type && (
                      <span className="font-mono text-[11px] text-slate-400">
                        ({step.task_type})
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    {step.provider && (
                      <span
                        className={`rounded px-2 py-0.5 ${
                          step.provider === "ollama"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-sky-500/20 text-sky-300"
                        }`}
                      >
                        {step.provider === "ollama"
                          ? `Local Ollama (${step.model ?? "llama3.2:3b"})`
                          : `Cloud Gemini (${step.model ?? "gemini"})`}
                      </span>
                    )}
                    {step.escalation_reason && (
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">
                        reason: {step.escalation_reason}
                      </span>
                    )}
                    {step.prompt_tokens !== undefined && (
                      <span className="text-slate-400">
                        in:{step.prompt_tokens} / out:{step.completion_tokens ?? 0}
                      </span>
                    )}
                    {step.latency_ms !== undefined && (
                      <span className="text-slate-300">{step.latency_ms}ms</span>
                    )}
                  </div>
                </div>

                {isTool && typeof step.payload.toolName === "string" && (
                  <div className="mt-2 font-mono text-xs text-slate-300">
                    Tool: <span className="text-sky-300">{step.payload.toolName}</span>{" "}
                    <span className="text-slate-500">
                      {JSON.stringify(step.payload.args ?? {})}
                    </span>
                  </div>
                )}

                {Object.keys(step.payload).length > 0 && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => togglePayload(step.step_id)}
                      className="font-mono text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      {isExpanded ? "Hide payload" : "Inspect JSON payload"}
                    </button>
                    {isExpanded && (
                      <pre className="mt-2 overflow-x-auto rounded bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                        {JSON.stringify(step.payload, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Final Findings Report */}
      {run.analysis_output && (
        <section className="rounded-xl border border-slate-800 bg-[#0f1624] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Root-Cause Analysis Report
            </h2>
            <span className="rounded border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-xs text-slate-200">
              Action: {run.analysis_output.recommendedAction} &bull; Confidence:{" "}
              {(run.analysis_output.overallConfidence * 100).toFixed(0)}%
            </span>
          </div>

          <p className="text-sm text-slate-300">
            {run.analysis_output.executiveSummary}
          </p>

          {run.analysis_output.findings.length > 0 && (
            <div className="space-y-3">
              {run.analysis_output.findings.map((finding) => (
                <div
                  key={finding.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/80 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-rose-300">
                      {finding.severity}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                      {finding.category}
                    </span>
                    <h3 className="text-sm font-semibold text-white">
                      {finding.title}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-300">{finding.rootCause}</p>
                  <p className="text-xs text-emerald-300">
                    Fix: {finding.suggestedFix}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {finding.codeCitations.map((cit, i) => (
                      <span
                        key={`${cit.filePath}-${i}`}
                        className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
                      >
                        Verified: {cit.filePath}:{cit.startLine}-{cit.endLine}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function StepIcon({ step }: { step: TraceStepRecord }) {
  if (step.event_type === "hallucinated_citation_caught") {
    return <AlertOctagon className="h-4 w-4 text-amber-400" />;
  }
  if (step.stage === "redact") {
    return <Lock className="h-4 w-4 text-emerald-400" />;
  }
  if (step.stage === "retrieve") {
    return <Database className="h-4 w-4 text-sky-400" />;
  }
  if (step.stage === "mcp_tool") {
    return <Wrench className="h-4 w-4 text-purple-400" />;
  }
  if (step.provider === "gemini") {
    return <Sparkles className="h-4 w-4 text-sky-400" />;
  }
  return <Cpu className="h-4 w-4 text-emerald-400" />;
}
