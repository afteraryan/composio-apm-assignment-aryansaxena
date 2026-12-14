import { NextResponse, type NextRequest } from "next/server";
import { trafficWatch } from "@/lib/spend/traffic";

/**
 * Counts requests for the traffic alert (lib/spend/traffic.ts). It never blocks a request.
 * Not counted: static files, link prefetches the browser makes on its own, /api/health (the uptime checker) and
 * /ingest (analytics events, app/ingest/[...path]/route.ts).
 *
 * It also removes a trailing slash with a 308 redirect, as Next does by default. next.config.mjs turns Next's own
 * redirect off so that /ingest keeps its slashes; /ingest is not matched here.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    // A new URL from text, not a clone of nextUrl: a clone puts the slash back when it is turned into text.
    // Leading slashes are made one, so "//other.site/" can never become a redirect to another site.
    const to = (pathname.replace(/\/+$/, "").replace(/^\/+/, "/") || "/") + req.nextUrl.search;
    return NextResponse.redirect(new URL(to, req.url), 308);
  }
  const prefetch = req.headers.get("next-router-prefetch") || /prefetch/i.test(req.headers.get("sec-purpose") ?? req.headers.get("purpose") ?? "");
  if (!prefetch && req.nextUrl.pathname !== "/api/health") trafficWatch().hit();
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logos/|ingest/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
