import type { RunRecord } from "@sentinel-ops/shared";
import { RunWorkbench } from "@/components/RunWorkbench";
import { listRuns } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function WorkbenchPage() {
  let initialRuns: RunRecord[] = [];
  try {
    initialRuns = await listRuns(20);
  } catch {
    initialRuns = [];
  }

  return <RunWorkbench initialRuns={initialRuns} />;
}
