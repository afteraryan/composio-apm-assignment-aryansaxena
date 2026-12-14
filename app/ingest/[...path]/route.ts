/**
 * Forwards the browser's PostHog requests to PostHog, so they go to this site's own address and ad blockers do not drop
 * them. A route handler and not a rewrite in next.config, because rewrites are fixed at build time and POSTHOG_HOST is
 * read at run time.
 *
 * Safe by construction: it only ever calls the two PostHog hosts from lib/analytics/config.ts, never a host taken from
 * the request. /ingest/static/... and /ingest/array/... (scripts and the project's remote config, which session replay
 * needs) go to the assets host, everything else to the ingestion host, as in PostHog's own proxy setup. Cookies are not passed
 * on. The visitor's address is sent as one X-Forwarded-For value, taken the same way as for the daily limits
 * (lib/spend/visitor.ts), so PostHog can look up the country and city; the project's "Discard client IP data" setting
 * makes PostHog drop the address after that lookup. Without it every visitor showed this server's location.
 * With no POSTHOG_KEY it answers 404.
 */
import { analyticsConfig, keepEventsOnLegacyEndpoint } from "@/lib/analytics/config";
import { clientIp } from "@/lib/spend/visitor";

export const dynamic = "force-dynamic";

/** Request headers PostHog needs. Everything else (cookies, auth, the visitor's own IP headers) stays here. */
const PASS_REQUEST = ["content-type", "content-encoding", "accept", "accept-language", "user-agent"];
/** Response headers passed back. Not content-encoding or content-length: fetch has already decoded the body. */
const PASS_RESPONSE = ["content-type", "cache-control", "etag", "last-modified"];
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
/** PostHog's remote config for this project, e.g. /array/phc_x/config. */
const REMOTE_CONFIG = /^\/array\/[^/]+\/config$/;


async function forward(req: Request): Promise<Response> {
  const cfg = analyticsConfig();
  if (!cfg) return new Response("Not found", { status: 404 });
  // The path is read from the address and not from params, so a trailing slash survives (PostHog uses them, and
  // next.config.mjs turns off the automatic trailing slash redirect for this reason; proxy.ts keeps it for other pages).
  const url = new URL(req.url);
  const rest = url.pathname.replace(/^\/ingest(?=\/)/, "");
  if (!rest.startsWith("/") || rest.includes("\\")) return new Response("Bad path", { status: 400 });
  const isAsset = rest.startsWith("/static/") || rest.startsWith("/array/");
  const base = isAsset ? cfg.assets : cfg.api;
  const target = new URL(base + rest);
  // Only PostHog: a path can never change the host, but check anyway.
  if (target.origin !== new URL(base).origin) return new Response("Bad path", { status: 400 });
  target.search = url.search;

  const headers = new Headers();
  for (const h of PASS_REQUEST) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  // One value only, set here: whatever the visitor put in their own X-Forwarded-For is never passed on.
  const ip = clientIp(req.headers);
  if (ip !== "unknown") headers.set("x-forwarded-for", ip);

  let body: ArrayBuffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
    // Read in pieces and stop past the cap, so a body with no content-length (chunked) cannot fill the memory.
    const read = await readCapped(req, MAX_BODY_BYTES);
    if (!read) return new Response("Too large", { status: 413 });
    body = read;
  }

  try {
    const res = await fetch(target, { method: req.method, headers, body, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const out = new Headers();
    for (const h of PASS_RESPONSE) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    if (req.method === "GET" && res.ok && REMOTE_CONFIG.test(rest)) {
      return new Response(keepEventsOnLegacyEndpoint(await res.text()), { status: res.status, headers: out });
    }
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    return new Response("PostHog could not be reached", { status: 502 });
  }
}

/** The request body, or null once it passes max bytes (reading stops there). */
async function readCapped(req: Request, max: number): Promise<ArrayBuffer | null> {
  if (!req.body) return new ArrayBuffer(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out.buffer;
}

export const GET = forward;
export const POST = forward;
export const HEAD = forward;
