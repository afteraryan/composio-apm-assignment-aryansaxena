/**
 * Free step before triage: open the website the visitor typed or pasted, and keep what the page says. Triage's web search does not know many small or new sites; a page that loads shows the
 * site exists. No model call. What the page says is untrusted and goes to triage as data.
 */
import { domainOf } from "../search/suggest";
import { htmlToText, safeGet } from "./web";
import { browserMode, renderPage } from "./browser";

export type SitePage = { url: string; title: string | null; text: string };

/** How much of the page triage reads. The title and first lines say what a site is. */
const TEXT_CHARS = 800;

/**
 * The address to open: only one the visitor typed or pasted. A bare name is never turned into a guessed address:
 * almost every short word has a .com that loads something, and a test showed such pages (figna.com, a redirect to an
 * ad site for trella.com) made typos look like real apps.
 */
export function probeUrls(input: string): string[] {
  const typed = input.trim();
  if (!domainOf(typed)) return [];
  return [/^https?:\/\//i.test(typed) ? typed : `https://${typed}`];
}

/** Below this much text, besides the title, a page is taken to be built by JavaScript and is read again in the browser. */
const THIN_TEXT_CHARS = 200;

/** The page's title and text, cleaned. Null for a blank or parked page, which says nothing about an app. */
function pageOf(html: string, finalUrl: string): SitePage | null {
  const { title, text } = htmlToText(html, finalUrl);
  const clean = text.replace(/\s+/g, " ").trim();
  if (!title && clean.length < 40) return null;
  return { url: finalUrl, title, text: clean.slice(0, TEXT_CHARS) };
}

/**
 * Open one address. First a plain download (lib/agent/web.ts: public addresses only, every redirect checked, time and
 * size limits). When that gives almost no text, the same address is read once more in the headless browser the
 * research already uses (lib/agent/browser.ts: the same public-address checks), so a site built with JavaScript shows
 * its words. Skipped when the server said the page does not exist or needs a login: the browser gets the same answer.
 */
async function openOne(url: string): Promise<SitePage | null> {
  let plain: SitePage | null = null;
  let status = 0;
  try {
    const res = await safeGet(url, "text/html");
    status = res.status;
    if (res.status >= 200 && res.status < 300 && /html/i.test(res.contentType)) plain = pageOf(res.body, res.finalUrl);
  } catch {
    // Not reachable as a plain download: the browser may still read it.
  }
  const thin = !plain || plain.text.length < THIN_TEXT_CHARS;
  if (!thin || browserMode() === "off" || status === 404 || status === 410 || status === 401) return plain;
  try {
    const r = await renderPage(url);
    const rendered = r.status !== null && r.status >= 400 ? null : pageOf(r.html, r.finalUrl);
    return rendered && rendered.text.length > (plain?.text.length ?? -1) ? rendered : plain;
  } catch {
    return plain;
  }
}

/** The page at the typed address, when it loads with something on it, or null. */
export async function probeSite(input: string): Promise<SitePage | null> {
  const urls = probeUrls(input);
  if (urls.length === 0) return null;
  const pages = await Promise.all(urls.map(openOne));
  return pages.find((p) => p !== null) ?? null;
}
