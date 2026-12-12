import { browserCheck } from "@/lib/agent/browser-check";
import { requestIsAdmin } from "@/lib/spend/admin-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET: reads three fixed OAuth docs pages in the browser with Chrome's JavaScript speed-up on and off, and returns
 * the times as JSON. Takes about a minute. No model call, so no spend. 404 without the admin secret.
 */
export async function GET(req: Request) {
  if (!requestIsAdmin(req)) return new Response("Not found", { status: 404 });
  const result = await browserCheck();
  if (!result) return Response.json({ error: "A check is already running. Try again in a minute." }, { status: 409 });
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}
