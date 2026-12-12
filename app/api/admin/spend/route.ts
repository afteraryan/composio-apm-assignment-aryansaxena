import { activeRunCount, queuedRunCount } from "@/lib/agent/run";
import { getLedger } from "@/lib/spend/ledger";
import { spendConfig } from "@/lib/spend/config";
import { getVisitors } from "@/lib/spend/visitor";
import { entryVisitorLabel } from "@/lib/spend/activity";
import { requestIsAdmin } from "@/lib/spend/admin-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

/** GET: the spend record as JSON. All dollar figures are estimates. 404 without the admin secret. */
export async function GET(req: Request) {
  if (!requestIsAdmin(req)) return notFound();
  const snap = await getLedger().snapshot();
  const cfg = spendConfig();
  const newGuides = { left: await getVisitors().balance({ perDay: cfg.dailyNewGuides, max: cfg.newGuidesBalanceMax }), addedEachDay: cfg.dailyNewGuides, max: cfg.newGuidesBalanceMax };
  return Response.json({ note: "All dollar figures are estimates from the SDK price table, not the bill.", runActiveNow: activeRunCount() > 0, activeRunsInMemory: activeRunCount(), runsWaiting: queuedRunCount(), newGuidesOnServer: newGuides, ...snap, entries: snap.entries.map((e) => ({ ...e, visitorTag: entryVisitorLabel(e.visitor) })) });
}

/** POST: reset the period (use when the monthly credit renews). A form post goes back to the page; anything else gets JSON. */
export async function POST(req: Request) {
  if (!requestIsAdmin(req)) return notFound();
  await getLedger().reset();
  if ((req.headers.get("content-type") ?? "").includes("form")) return new Response(null, { status: 303, headers: { Location: "/admin/spend" } });
  return Response.json({ ok: true });
}
