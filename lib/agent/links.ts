/**
 * The links on a page the agent has read, so it can follow leads: docs that link to pricing, a review page that
 * links to the required assessor, a changelog entry, a forum thread.
 */
import { decodeEntities, type PageText } from "./web";

export type PageLink = { url: string; text: string };

const SKIP = /^(mailto:|tel:|javascript:|data:|#)/i;
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|mp4|zip)(\?|$)/i;

/** All distinct http(s) links on a page, with their link text. Uses the raw HTML when kept, else Markdown links in the text. */
export function pageLinks(page: PageText): PageLink[] {
  const base = page.finalUrl ?? page.url;
  const out = new Map<string, PageLink>();
  const add = (href: string, text: string) => {
    const h = decodeEntities(href.trim());
    if (!h || SKIP.test(h)) return;
    let u: URL;
    try {
      u = new URL(h, base);
    } catch {
      return;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return;
    u.hash = "";
    const url = u.toString();
    if (ASSET.test(u.pathname)) return;
    const t = decodeEntities(text.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 120);
    const prev = out.get(url);
    if (!prev || (!prev.text && t)) out.set(url, { url, text: t });
  };
  if (page.raw) {
    for (const m of page.raw.matchAll(/<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) add(m[2] ?? m[3] ?? "", m[4] ?? "");
  }
  for (const m of page.text.matchAll(/\[([^\]]{0,200})\]\((https?:\/\/[^)\s]+)\)/g)) add(m[2], m[1]);
  return [...out.values()];
}

/**
 * The page's links on its own site, as lines "- text: address", for the end of read_page's first chunk. A menu read as
 * text shows only words ("- MCP Server"), and searchers guessed the addresses, often wrongly (13 December 2026).
 */
export function sameSiteLinkLines(page: PageText, max = 120): string {
  let host = "";
  try {
    host = new URL(page.finalUrl ?? page.url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
  const same = pageLinks(page).filter((l) => l.url.includes(`//${host}`) || l.url.includes(`.${host}`));
  if (same.length === 0) return "";
  const lines = same.slice(0, max).map((l) => `- ${l.text || "(no link text)"}: ${l.url}`);
  return `Links on this page to the same site (${same.length}${same.length > max ? `, first ${max} shown` : ""}):\n${lines.join("\n")}`;
}

/** Links as lines for the agent: same site first, then other sites. Optional filter on link text or URL. */
export function formatLinks(page: PageText, filter?: string, max = 150): string {
  let links = pageLinks(page);
  if (filter) {
    const f = filter.toLowerCase();
    links = links.filter((l) => l.url.toLowerCase().includes(f) || l.text.toLowerCase().includes(f));
  }
  let host = "";
  try {
    host = new URL(page.finalUrl ?? page.url).hostname.replace(/^www\./, "");
  } catch {
    /* ignore */
  }
  const same = links.filter((l) => l.url.includes(`//${host}`) || l.url.includes(`.${host}`));
  const other = links.filter((l) => !same.includes(l));
  const fmt = (l: PageLink) => `- ${l.text || "(no link text)"}: ${l.url}`;
  const lines = [
    same.length ? `Links on the same site (${same.length}):` : null,
    ...same.slice(0, max).map(fmt),
    other.length ? `\nLinks to other sites (${other.length}):` : null,
    ...other.slice(0, max).map(fmt),
  ].filter((x): x is string => x !== null);
  const total = same.length + other.length;
  if (total === 0) return filter ? `No links matching "${filter}" on this page.` : "No links found on this page (it may have been read as data, which has no links).";
  return `${total} links${filter ? ` matching "${filter}"` : ""}${total > max * 2 ? ` (showing the first ${max} of each group)` : ""}:\n${lines.join("\n")}`;
}
