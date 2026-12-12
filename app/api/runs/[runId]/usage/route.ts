import { loadRunUsage } from "@/lib/agent/run";
import { isSafeId } from "@/lib/guide/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What each query of one run used: its step, its times, and the tokens and cost of every model.
 * For a run still going it returns the queries that have ended so far. 404 when there is no such run, or the run was
 * saved before usage was recorded. All dollar figures are estimates from the SDK price table, not the bill.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const view = isSafeId(runId) ? await loadRunUsage(runId) : null;
  if (!view) return Response.json({ error: "No usage is recorded for this run." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json(view, { headers: { "Cache-Control": "no-store" } });
}
