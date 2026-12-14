import Link from "next/link";
import type { RunDetailResponse } from "@sentinel-ops/shared";
import { TraceWaterfall } from "@/components/TraceWaterfall";
import { getRunDetail } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  let detail: RunDetailResponse | null = null;
  let loadError: string | null = null;

  try {
    detail = await getRunDetail(id);
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }

  if (!detail) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 space-y-3">
        <h1 className="text-lg font-semibold text-white">
          Unable to load execution trace
        </h1>
        <p className="font-mono text-xs text-rose-200">
          {loadError ?? `Run ${id} was not found.`}
        </p>
        <Link
          href="/workbench"
          className="inline-block rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
        >
          &larr; Return to Workbench
        </Link>
      </div>
    );
  }

  return <TraceWaterfall detail={detail} />;
}
