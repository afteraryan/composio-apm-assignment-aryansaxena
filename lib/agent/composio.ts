/**
 * Code-side check of Composio's public toolkit page, done before the agent starts.
 * Answers "Do you need your own OAuth app for this provider?" within seconds, with a
 * quote our code found on the page.
 */
import type { Answer, Claim, ComposioAnswer, PageRead } from "../guide/schema";
import { findQuote } from "../guide/quote-check";
import type { RunContext } from "./context";
import { htmlToText, safeGet } from "./web";

import { MANAGED_AUTH_URL } from "../guide/urls";
export { MANAGED_AUTH_URL };
const TOOLKIT_BASE = "https://docs.composio.dev/toolkits/";

/**
 * Composio serves the same toolkit page as HTML or as markdown depending on the request, so the
 * label appears as "Composio-managed OAuth not available" or "**Composio-managed OAuth available?** No".
 * Patterns are tried in order; the matched text becomes the quote.
 */
const PATTERNS: { re: RegExp; answer: Answer }[] = [
  { re: /Composio-managed OAuth not available/i, answer: "no" },
  { re: /Composio-managed OAuth available\?\**\s*No\b/i, answer: "no" },
  { re: /Composio has no managed OAuth app for [^.,\n]{1,60}/i, answer: "no" },
  { re: /Composio-managed OAuth available\?\**\s*Yes\b/i, answer: "yes" },
  { re: /Composio-managed OAuth available(?!\?)/i, answer: "yes" },
];

function managedStatus(text: string): { managed: Answer; quote: string | null } {
  for (const p of PATTERNS) {
    const m = text.match(p.re);
    if (m) return { managed: p.answer, quote: m[0] };
  }
  return { managed: "unknown", quote: null };
}

export type ComposioCheck = {
  answer: ComposioAnswer;
  /** Readable text of the toolkit page, given to the agent as a starting point. */
  toolkitText: string | null;
  /** Provider developer links found on the toolkit page (for example the console URL). */
  providerLinks: string[];
  /** The redirect URI Composio's own toolkit page tells developers to add, or null when the page shows none. */
  redirectUri: string | null;
  /** Other Composio toolkits for the same provider, for example "Acme MCP" beside "Acme". */
  relatedToolkits: { name: string; url: string; sharedApp: boolean }[];
};

/** The redirect URI on a Composio toolkit page: a backend.composio.dev address next to the word "redirect". */
export function redirectUriFrom(text: string): string | null {
  const flat = text.replace(/\s+/g, " ");
  let best: string | null = null;
  for (const m of flat.matchAll(/https:\/\/backend\.composio\.dev\/[^\s`'")\]<>]+/g)) {
    const around = flat.slice(Math.max(0, (m.index ?? 0) - 200), (m.index ?? 0) + 200).toLowerCase();
    const uri = m[0].replace(/[.,;:]+$/, "");
    if (around.includes("redirect")) return uri;
    best ??= uri;
  }
  return best;
}

function candidates(slug: string, name: string): string[] {
  const set = new Set([slug, slug.replace(/-/g, ""), name.toLowerCase().replace(/[^a-z0-9]/g, "")]);
  return [...set].filter(Boolean).slice(0, 3);
}

function extractLinks(html: string): string[] {
  const out = new Set<string>();
  // Links may come as HTML (href="...") or as markdown ([text](url)).
  for (const m of html.matchAll(/(?:href="|\]\()(https?:\/\/[^"#)\s]+)/g)) {
    const u = m[1].replace(/&amp;/g, "&");
    if (/composio\.dev|composio\.ai|github\.com\/composio|twitter|x\.com|linkedin|discord|youtube/i.test(u)) continue;
    if (/develop|console|apps|oauth|api|portal|admin|platform|cloud/i.test(u)) out.add(u);
  }
  return [...out].slice(0, 10);
}

function claim(text: string, sourceUrl: string | null, quote: string | null, pageText: string | null, note: string | null): Claim {
  const now = new Date().toISOString();
  const m = quote && pageText ? findQuote(pageText, quote) : null;
  return {
    id: "composio",
    text,
    sourceUrl,
    quote,
    endpointUrl: null,
    evidence: {
      label: m?.found ? ("quote_confirmed" as const) : sourceUrl ? ("source_cited" as const) : ("unverified" as const),
      reason: m?.found ? ("quote_found" as const) : sourceUrl ? ("page_not_checkable" as const) : ("no_source" as const),
      checkedAt: now,
      excerpt: m?.excerpt ?? null,
      endpoint: null,
      note,
    },
    check: null,
  };
}

/** The provider's name without a bracketed note, for example "Acme" from "Acme (Acme Cloud Platform)". */
export const shortProviderName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "").trim() || name;

type CatalogHit = { managed: "yes" | "no"; path: string };

/**
 * Look the provider up in Composio's public list of OAuth toolkits. The list has two tables:
 * "Composio-managed OAuth available" (Composio has a shared app) and "Bring your own OAuth app".
 * A match must be exact (by slug or by name), so "Acme MCP" is not "Acme".
 * Returns null when the list could not be read.
 */
async function catalogLookup(
  ctx: RunContext,
  slug: string,
  name: string,
): Promise<{ text: string; hit: CatalogHit | null; related: ComposioCheck["relatedToolkits"] } | null> {
  let text: string;
  try {
    const r = await safeGet(MANAGED_AUTH_URL);
    if (r.status !== 200) return null;
    text = htmlToText(r.body).text;
  } catch {
    return null;
  }
  const byo = text.indexOf("Bring your own OAuth app (");
  if (byo < 0 || text.indexOf("Composio-managed OAuth available (") < 0) return null;
  ctx.pageReads.push({ url: MANAGED_AUTH_URL, finalUrl: MANAGED_AUTH_URL, status: 200, chars: text.length, checkable: true, note: null, readBy: "composio_check" });
  ctx.pages.set(MANAGED_AUTH_URL, { url: MANAGED_AUTH_URL, finalUrl: MANAGED_AUTH_URL, status: 200, title: null, text, checkable: true, note: null });
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wantSlugs = new Set([norm(slug), norm(name), norm(shortProviderName(name))]);
  const base = shortProviderName(name).toLowerCase();
  let hit: CatalogHit | null = null;
  const related: ComposioCheck["relatedToolkits"] = [];
  for (const m of text.matchAll(/\| \[([^\]]+)\]\(\/toolkits\/([^)]+?)(?:\.md)?\) \| `([^`]+)` \|/g)) {
    const [, toolkitName, path, code] = m;
    const sharedApp = (m.index ?? 0) < byo;
    if (!hit && (wantSlugs.has(norm(code)) || wantSlugs.has(norm(toolkitName)))) {
      hit = { managed: sharedApp ? "yes" : "no", path };
    } else if (toolkitName.toLowerCase().startsWith(base + " ")) {
      related.push({ name: toolkitName, url: TOOLKIT_BASE + path, sharedApp });
    }
  }
  return { text, hit, related };
}

/** What the guide tells the developer about Composio, in the agreed wording. */
export function composioAnswerText(managed: "yes" | "no", hasToolkit: boolean, name: string): string {
  const p = shortProviderName(name);
  if (managed === "yes")
    return `Composio has a shared ${p} app. With it, you skip every step in this guide. Your users will see Composio's name on the 'Allow' screen, and some ${p} rate limits are shared with other Composio customers. Use this guide when you want your own ${p} app.`;
  if (hasToolkit) return `Composio has no shared ${p} app, so you need your own. This guide shows how.`;
  return `Composio's list of OAuth apps has no ${p}, so you cannot connect ${p} through Composio yet.`;
}


/**
 * What code read in Composio's list. The table an app stands in decides the answer, and a single row does not show
 * its table, so this is recorded as a check by code, not as a quote for the second check to judge.
 */
function listClaim(name: string, managed: "yes" | "no" | null): Claim {
  const p = shortProviderName(name);
  const text =
    managed === null
      ? `Composio's list of OAuth apps does not include ${p}.`
      : `Composio's list of OAuth apps has ${p} under "${managed === "yes" ? "Composio-managed OAuth available" : "Bring your own OAuth app"}".`;
  const c = claim(text, MANAGED_AUTH_URL, null, null, null);
  return {
    ...c,
    endpointUrl: MANAGED_AUTH_URL,
    evidence: {
      ...c.evidence,
      label: "endpoint_checked",
      reason: "endpoint_response",
      note: null,
      endpoint: { url: MANAGED_AUTH_URL, status: 200, contentType: null, bodyExcerpt: "", error: null, checkedAt: c.evidence.checkedAt },
    },
  };
}

export async function checkComposio(ctx: RunContext, slug: string, name: string): Promise<ComposioCheck> {
  const misses: { url: string; status: number | null }[] = [];
  const catalog = await catalogLookup(ctx, slug, name);
  if (catalog && !catalog.hit) {
    const text = composioAnswerText("no", false, name);
    return {
      answer: {
        managedOAuth: "no",
        toolkitUrl: null,
        answer: text,
        reasonsForOwnApp: [],
        claim: listClaim(name, null),
      },
      toolkitText: null,
      providerLinks: [],
      redirectUri: null,
      relatedToolkits: catalog.related,
    };
  }
  const toTry = catalog?.hit ? [catalog.hit.path] : candidates(slug, name);
  for (const c of toTry) {
    const url = TOOLKIT_BASE + c;
    let status: number | null = null;
    try {
      const r = await safeGet(url);
      status = r.status;
      if (r.status !== 200) {
        misses.push({ url, status });
        continue;
      }
      // Keep the page's images: Composio's toolkit pages show the provider's console screens step by step.
      const { text, images } = htmlToText(r.body, r.finalUrl);
      const record: PageRead = { url, finalUrl: r.finalUrl, status, chars: text.length, checkable: text.length > 400, note: null, readBy: "composio_check" };
      ctx.pageReads.push(record);
      ctx.pages.set(url, { url, finalUrl: r.finalUrl, status, title: null, text, checkable: true, note: null, images });
      // The catalog decides when it was readable; the toolkit page is the fallback.
      const fromPage = managedStatus(text);
      const hit = catalog?.hit;
      const managed = hit ? hit.managed : fromPage.managed;
      const answerText =
        managed === "unknown"
          ? `Composio has a ${shortProviderName(name)} toolkit page, but our check could not tell whether Composio has a shared app for it.`
          : composioAnswerText(managed, true, name);
      return {
        answer: {
          managedOAuth: managed,
          toolkitUrl: url,
          answer: answerText,
          reasonsForOwnApp: [],
          claim: hit ? listClaim(name, hit.managed) : claim(answerText, url, fromPage.quote, text, null),
        },
        toolkitText: text.slice(0, 12_000),
        providerLinks: extractLinks(r.body),
        redirectUri: redirectUriFrom(text),
        relatedToolkits: catalog?.related ?? [],
      };
    } catch {
      misses.push({ url, status });
      ctx.pageReads.push({ url, finalUrl: null, status, chars: 0, checkable: false, note: "Could not reach the page.", readBy: "composio_check" });
    }
  }
  // Only reached when Composio's list could not be read and no toolkit page was found.
  const text = `Composio's list of OAuth apps could not be read during this run, and no Composio page for ${shortProviderName(name)} was found.`;
  const checkedAt = new Date().toISOString();
  const last = misses[misses.length - 1];
  const notFound = claim(text, null, null, null, `Tried: ${misses.map((m) => `${m.url} (${m.status ?? "no response"})`).join(", ")}`);
  if (last && last.status !== null) {
    notFound.endpointUrl = last.url;
    notFound.evidence = {
      ...notFound.evidence,
      label: "endpoint_checked",
      reason: "endpoint_response",
      endpoint: { url: last.url, status: last.status, contentType: null, bodyExcerpt: "", error: null, checkedAt },
    };
  }
  return {
    answer: {
      managedOAuth: "unknown",
      toolkitUrl: null,
      answer: `${text} Check Composio's list of shared apps: ${MANAGED_AUTH_URL}.`,
      reasonsForOwnApp: [],
      claim: notFound,
    },
    toolkitText: null,
    providerLinks: [],
    redirectUri: null,
    relatedToolkits: catalog?.related ?? [],
  };
}
