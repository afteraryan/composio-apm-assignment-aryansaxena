/**
 * Guide data comes from web pages, so any address in it may be crafted. Before an address becomes a link or an
 * image on our pages, it must be a plain http or https address. Anything else (javascript:, data:, vbscript:,
 * file:, a relative path) gives null, and the caller shows no link.
 */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = url.trim();
  if (!/^https?:\/\//i.test(u)) return null;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}
