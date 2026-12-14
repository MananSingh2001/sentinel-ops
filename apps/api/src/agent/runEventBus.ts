import { EventEmitter } from "node:events";
import type { RunRecord, TraceStepRecord } from "@sentinel-ops/shared";

export interface RunStreamListeners {
  onStep: (step: TraceStepRecord) => void;
  onComplete: (run: RunRecord) => void;
}

export class RunEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  emitTraceStep(step: TraceStepRecord): void {
    this.emitter.emit(`step:${step.run_id}`, step);
  }

  emitRunCompleted(run: RunRecord): void {
    this.emitter.emit(`done:${run.run_id}`, run);
  }

  subscribe(runId: string, listeners: RunStreamListeners): () => void {
    const stepEvent = `step:${runId}`;
    const doneEvent = `done:${runId}`;
    this.emitter.on(stepEvent, listeners.onStep);
    this.emitter.on(doneEvent, listeners.onComplete);

    return () => {
      this.emitter.off(stepEvent, listeners.onStep);
      this.emitter.off(doneEvent, listeners.onComplete);
    };
  }
}
