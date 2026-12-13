import { runGuide } from "@/lib/agent/run";
import { isAdminSecret } from "@/lib/spend/admin";
import { isDeployed } from "@/lib/spend/config";
import { clientIp, getVisitors } from "@/lib/spend/visitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { input: string, refresh?: boolean, exact?: boolean }
 *   exact: the visitor chose "No, research what I typed", so no spelling suggestion is offered again.
 * 200 { runId, slug, mode: "started" | "attached" | "cached" }
 *   started: a new run began. attached: a run for this provider was already going.
 *   cached: a saved guide exists; open /api/guides/<slug> directly (its run log may not exist).
 * 400 { error } for junk input. 409 { error, ask } when no run starts because the visitor is asked first: did they mean
 * another app (ask.type "did_you_mean"), or can they paste the app's website (ask.type "need_link"). 429 { error } when a limit is reached (the queue of waiting runs is full, the visitor's daily limit
 * when one is set, the server's balance of new guides, the spending limit).
 *   started also covers a run that waits in the queue: the run page shows its place and it starts by itself. 503 { error } when live research is not set up on this server.
 * On the server, refresh is honoured only with the header x-admin-secret; without it the saved guide is returned.
 */
export async function POST(req: Request) {
  let body: { input?: unknown; refresh?: unknown; exact?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON with an input field." }, { status: 400 });
  }
  const input = typeof body.input === "string" ? body.input : "";
  const admin = isAdminSecret(req.headers.get("x-admin-secret"));
  // The hashed visitor id (and its secret file) exists only on the server. Locally every request is "local".
  const visitor = isDeployed() ? await getVisitors().idFor(clientIp(req.headers)) : "local";
  const start = await runGuide(input, { refresh: body.refresh === true, exact: body.exact === true, admin, visitor });
  if (!start.ok) return Response.json(start.ask ? { error: start.error, ask: start.ask } : { error: start.error }, { status: start.httpStatus });
  // Do not await start.finished: the run continues in the background.
  start.finished.catch(() => {});
  return Response.json({ runId: start.runId, slug: start.slug, mode: start.mode });
}
