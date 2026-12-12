import { NextResponse, type NextRequest } from "next/server";
import { trafficWatch } from "@/lib/spend/traffic";

/**
 * Counts requests for the traffic alert (lib/spend/traffic.ts). It never blocks or changes a request.
 * Not counted: static files, link prefetches the browser makes on its own, and /api/health (the uptime checker).
 */
export function proxy(req: NextRequest) {
  const prefetch = req.headers.get("next-router-prefetch") || /prefetch/i.test(req.headers.get("sec-purpose") ?? req.headers.get("purpose") ?? "");
  if (!prefetch && req.nextUrl.pathname !== "/api/health") trafficWatch().hit();
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logos/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
