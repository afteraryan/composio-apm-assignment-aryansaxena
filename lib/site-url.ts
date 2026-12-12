/**
 * The site's public address, for links written into text that leaves the site (the developer prompt, llms.txt).
 * PUBLIC_SITE_URL wins; otherwise the address the visitor used, as the host's proxy reports it.
 */
export function siteOrigin(req: Request): string {
  const set = process.env.PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (set) return set;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0] ?? new URL(req.url).protocol.replace(":", "");
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}
