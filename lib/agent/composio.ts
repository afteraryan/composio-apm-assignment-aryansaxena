/**
 * Code-side check of Composio's public docs, done before the agent starts. Answers "Can I connect this provider
 * through Composio, and do I need my own OAuth app?" within seconds, from what our code read on Composio's pages.
 *
 * How it works:
 * 1. Read Composio's list of every toolkit (TOOLKITS_LIST_URL, one table row per toolkit with its login type and
 *    whether Composio has a shared app).
 * 2. Collect every toolkit that matches the provider: the same name or slug, a simple variant of the name, or a
 *    name that starts with the provider's name ("Acme MCP" for Acme).
 * 3. Read the own pages of the best few matches (at most MAX_PAGE_READS) for their login type and shared app.
 * 4. Choose one toolkit by the order in ROUTE_ORDER and write the answer for it (composioAnswerText).
 */
import type { Claim, ComposioAnswer } from "../guide/schema";
import { loginWords, type ComposioSupport } from "../guide/composio-support";
import { findQuote } from "../guide/quote-check";
import type { RunContext } from "./context";
import { htmlToText, safeGet, type FetchResult } from "./web";

import { MANAGED_AUTH_URL, TOOLKITS_LIST_URL, TOOLKITS_PAGE_URL } from "../guide/urls";
export { MANAGED_AUTH_URL, TOOLKITS_LIST_URL, TOOLKITS_PAGE_URL };
const TOOLKIT_BASE = "https://docs.composio.dev/toolkits/";

/** At most this many toolkit pages are read per run, in parallel. The list gives the rest. */
export const MAX_PAGE_READS = 3;
/** At most this many matching toolkits are kept (the provider's own first). */
const MAX_MATCHES = 12;
/** At most this many other toolkits are named in the answer. */
const MAX_NAMED = 5;

/** How a GET is made. Tests pass saved pages instead of the network. */
export type Getter = (url: string, accept?: string) => Promise<Pick<FetchResult, "status" | "body" | "finalUrl">>;

export type ComposioCheck = {
  answer: ComposioAnswer;
  /** Readable text of the OAuth toolkit's page, given to the agent as a starting point. */
  toolkitText: string | null;
  /** Provider developer links found on the toolkit page (for example the console URL). */
  providerLinks: string[];
  /** The redirect URI Composio's own toolkit page tells developers to add, or null when the page shows none. */
  redirectUri: string | null;
  /** Other Composio toolkits for the same provider, for example "Acme MCP" beside "Acme". */
  relatedToolkits: NonNullable<ComposioAnswer["relatedToolkits"]>;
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

// ---------------- Composio's list of toolkits ----------------

/** One row of Composio's list of toolkits. managed: the "Managed App" column (Yes, No, or a dash for null). */
export type ToolkitRow = { name: string; slug: string; path: string; auth: string[]; managed: "yes" | "no" | null };

const yesNo = (x: string): "yes" | "no" | null => (/^yes$/i.test(x.trim()) ? "yes" : /^no$/i.test(x.trim()) ? "no" : null);
const authList = (x: string) =>
  x
    .split(/[,\s]+/)
    .map((a) => a.trim().toUpperCase())
    .filter((a) => /^[A-Z0-9_]+$/.test(a));

/**
 * The rows of Composio's list of toolkits (TOOLKITS_LIST_URL), for example
 * "| [Granola MCP](/toolkits/granola_mcp.md) | `GRANOLA_MCP` | 22 | 0 | DCR_OAUTH | No |".
 * Returns null when the page is not that list, so a changed page is never read as "no toolkit".
 */
export function parseToolkitList(md: string): ToolkitRow[] | null {
  if (!/\|\s*Toolkit\s*\|\s*Slug\s*\|.*\|\s*Auth\s*\|\s*Managed App\s*\|/i.test(md)) return null;
  const rows: ToolkitRow[] = [];
  const re = /^\| \[(.+?)\]\(\/toolkits\/([^)\s]+?)(?:\.md)?\) \| `([^`]+)` \| [^|]* \| [^|]* \| ([^|]+) \| ([^|]+) \|\s*$/gm;
  for (const m of md.matchAll(re)) {
    rows.push({ name: m[1].trim(), path: m[2], slug: m[3].trim(), auth: authList(m[4]), managed: yesNo(m[5]) });
  }
  // A list with a handful of rows is a broken page, not Composio's list of about 2,000 toolkits.
  return rows.length >= 20 ? rows : null;
}

const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Words a provider's name may carry that Composio's toolkit name often leaves out. */
const TRAILING_WORDS = /\s+(inc\.?|hq|app|apps|api|platform|software|cloud)$/i;
const DOMAIN_ENDING = /\.(com|io|ai|app|so|co|dev|net|org|me|xyz)$/i;

/** The forms of the provider's name to look for: as typed, without a bracketed note, a domain ending or a trailing word such as "HQ". */
export function nameVariants(name: string): string[] {
  const short = shortProviderName(name);
  const out = new Set<string>([name.trim(), short]);
  for (const v of [...out]) {
    out.add(v.replace(DOMAIN_ENDING, ""));
    out.add(v.replace(TRAILING_WORDS, ""));
  }
  return [...out].map((v) => v.trim()).filter((v) => norm(v).length > 0);
}

/**
 * exact: the toolkit has the provider's name or slug. choosable: the toolkit may be the answer, not only named in it.
 * closest: the only toolkit whose name starts with the provider's name, chosen for want of a better one. It may be the
 * provider under a longer name (Plausible Analytics) or one product of it (Meta Ads), so the answer says it is the closest.
 */
export type ToolkitMatch = { row: ToolkitRow; exact: boolean; choosable: boolean; closest?: boolean };

/**
 * Every toolkit in the list whose name is the provider's (ignoring case, spaces and punctuation) or starts with the
 * provider's name and a space. Which of them may be the answer:
 * - the same name or slug, and the provider's name plus "MCP" ("Granola MCP" for Granola);
 * - when there is none of those, a toolkit whose name starts with the provider's name, only if it is the only one
 *   ("Plausible Analytics" for Plausible). Several ("Google Ads", "Google Drive" and more for Google) are products of
 *   the provider, so none of them is chosen: the answer names them instead.
 * Choosable matches come first, exact ones first among them.
 */
export function matchToolkits(rows: ToolkitRow[], slug: string, name: string): ToolkitMatch[] {
  const variants = nameVariants(name);
  const keys = new Set([slug, ...variants].map(norm).filter(Boolean));
  const prefixes = variants.map((v) => v.toLowerCase() + " ");
  const exact: ToolkitMatch[] = [];
  const mcp: ToolkitMatch[] = [];
  const starts: ToolkitMatch[] = [];
  for (const row of rows) {
    const lower = row.name.toLowerCase();
    const p = prefixes.find((x) => lower.startsWith(x));
    if (keys.has(norm(row.name)) || keys.has(norm(row.slug))) exact.push({ row, exact: true, choosable: true });
    else if (p && norm(lower.slice(p.length)) === "mcp") mcp.push({ row, exact: false, choosable: true });
    else if (p) starts.push({ row, exact: false, choosable: false });
  }
  if (exact.length === 0 && mcp.length === 0 && starts.length === 1) Object.assign(starts[0], { choosable: true, closest: true });
  return [...exact, ...mcp, ...starts];
}

// ---------------- One toolkit's page ----------------

/** What a toolkit's own page says, from lines like "- **Auth:** DCR_OAUTH" and "- **Composio-managed OAuth available?** No". */
export type ToolkitPageFacts = { title: string | null; slug: string | null; auth: string[] | null; managed: "yes" | "no" | null; authLine: string | null; managedLine: string | null };

export function parseToolkitPage(body: string): ToolkitPageFacts {
  const authM = body.match(/\*\*Auth:\*\*\s*([^\n]+)/) ?? body.match(/^\s*-?\s*Auth:\s*([A-Z0-9_, ]+)$/m);
  const managedM = body.match(/\*\*Composio-managed OAuth available\?\*\*\s*([^\n]+)/i) ?? body.match(/Composio-managed OAuth available\?\s*(Yes|No|N\/A)\b/i);
  const auth = authM ? authList(authM[1]) : null;
  return {
    title: body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? null,
    slug: body.match(/\*\*Slug:\*\*\s*`([^`]+)`/)?.[1]?.trim() ?? null,
    auth: auth && auth.length > 0 ? auth : null,
    managed: managedM ? yesNo(managedM[1].replace(/[*\s]+$/g, "")) : null,
    authLine: authM ? authM[0].replace(/^[\s-]+/, "").trim() : null,
    managedLine: managedM ? managedM[0].trim() : null,
  };
}

// ---------------- Choosing a toolkit ----------------

/** How a toolkit connects, in the order code prefers them. */
export type ToolkitRoute = Extract<ComposioSupport, "shared_app" | "own_app" | "self_registers" | "api_key" | "other_login">;
export const ROUTE_ORDER: ToolkitRoute[] = ["shared_app", "own_app", "self_registers", "api_key", "other_login"];

const isOauth = (auth: string[]) => auth.some((a) => a === "OAUTH2" || a === "OAUTH1");

export function routeOf(t: Pick<ToolkitRow, "auth" | "managed">): ToolkitRoute {
  if (isOauth(t.auth)) return t.managed === "yes" ? "shared_app" : "own_app";
  if (t.auth.includes("DCR_OAUTH")) return "self_registers";
  if (t.auth.includes("API_KEY")) return "api_key";
  return "other_login";
}

/** Best first: toolkits that may be the answer, then by ROUTE_ORDER, then the provider's own name before a longer name, then the list's order. */
export function rankMatches<M extends ToolkitMatch>(matches: M[]): M[] {
  return matches
    .map((m, i) => ({ m, i }))
    .sort(
      (a, b) =>
        Number(b.m.choosable) - Number(a.m.choosable) ||
        ROUTE_ORDER.indexOf(routeOf(a.m.row)) - ROUTE_ORDER.indexOf(routeOf(b.m.row)) ||
        Number(b.m.exact) - Number(a.m.exact) ||
        a.i - b.i,
    )
    .map((x) => x.m);
}

const toolkitUrl = (row: Pick<ToolkitRow, "path">) => TOOLKIT_BASE + row.path;

// ---------------- The answer ----------------

/** At most MAX_NAMED names, then "and N more". */
function nameList(names: string[]): string {
  const shown = names.slice(0, MAX_NAMED);
  const more = names.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

/** The other toolkits, for "Composio also has: ...". */
const alsoHas = (others: string[]) => (others.length === 0 ? "" : ` Composio also has: ${nameList(others)}.`);

/**
 * What the guide tells the developer about Composio, in the agreed wording (Aryan, 13 December 2026). The first case
 * that fits: a shared OAuth app, the developer's own OAuth app, OAuth that registers itself, an API key, another login
 * type, no toolkit, or the list could not be read. `toolkit` is the chosen toolkit; `others` the other matches.
 */
export function composioAnswerText(
  support: ComposioSupport,
  name: string,
  toolkit?: { name: string; auth: string[]; closest?: boolean } | null,
  others: string[] = [],
): string {
  const p = shortProviderName(name);
  const t = toolkit?.name ?? p;
  const sameName = norm(t) === norm(p);
  // The toolkit is named in the sentence when its name is not the provider's.
  const through = sameName ? "" : ` through ${t}`;
  const also = alsoHas(others);
  if (toolkit?.closest) {
    // The toolkit may be only one product of the provider, so nothing is promised beyond that product.
    const closest = `Composio has no toolkit named ${p}. Its closest toolkit is ${t}.`;
    switch (support) {
      case "shared_app":
        return `${closest} It has a shared app, so if ${t} is what you need, you skip every step in this guide. Your users will see Composio's name on the 'Allow' screen, and some rate limits are shared with other Composio customers.${also}`;
      case "own_app":
        return `${closest} It works with your own OAuth app. This guide shows how to make one.${also}`;
      case "self_registers":
        return `${closest} It registers itself, so if ${t} is what you need, you do not need to make an app.${also}`;
      case "api_key":
        return `${closest} It uses an API key, not OAuth. Each user gives their own key.${also}`;
      case "other_login":
        return `${closest} It uses ${loginWords(toolkit.auth)}.${also}`;
    }
  }
  switch (support) {
    case "shared_app":
      return `Composio has a shared ${p} app${sameName ? "" : ` in its ${t} toolkit`}. With it, you skip every step in this guide. Your users will see Composio's name on the 'Allow' screen, and some ${p} rate limits are shared with other Composio customers. Use this guide when you want your own ${p} app.${also}`;
    case "own_app":
      return `Composio connects ${p}${through} with your own OAuth app. This guide shows how to make one.${also}`;
    case "self_registers":
      // A toolkit that is the provider's MCP server covers that server's tools; the guide's steps make the developer's
      // own app for the provider's API, so the answer says which is which (Atlassian, 13 December 2026: "no app to
      // make" next to steps that make one read as a contradiction).
      return `Composio connects ${p} through ${sameName ? `its ${t} toolkit` : t}. It registers itself, so you do not need to make an app.${!sameName && /\bmcp$/i.test(t.trim()) ? ` That covers the tools of ${t}, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.` : ""}${also}`;
    case "api_key":
      return `Composio connects ${p}${through} with an API key, not OAuth. Each user gives their own key.${also}`;
    case "other_login":
      return `Composio connects ${p} through ${sameName ? `its ${t} toolkit` : t}, with ${loginWords(toolkit?.auth ?? [])}.${also}`;
    case "not_supported":
    case "other_route":
      // others here are toolkits whose names start with the provider's name, none of them the provider itself.
      return others.length > 0
        ? `Composio has no toolkit for ${p} itself. It has ${others.length} toolkits whose names start with ${p}: ${nameList(others)}. Check the one for the product you need.`
        : `Composio has no toolkit for ${p} yet, so you cannot connect it through Composio.`;
    case "unknown":
      return "We could not check Composio's list during this run.";
  }
}

/** A claim checked by code: what it fetched, and what the response said. */
function codeClaim(text: string, url: string, status: number, bodyExcerpt: string, note: string | null = null): Claim {
  const c = claim(text, url, null, null, note);
  return {
    ...c,
    endpointUrl: url,
    evidence: {
      ...c.evidence,
      label: "endpoint_checked",
      reason: "endpoint_response",
      note,
      endpoint: { url, status, contentType: null, bodyExcerpt, error: null, checkedAt: c.evidence.checkedAt },
    },
  };
}

/** A toolkit as code knows it after the reads: the list's row, with the page's values when its page was read. */
type Known = ToolkitMatch & { page: { body: string; finalUrl: string; facts: ToolkitPageFacts } | null };

/**
 * What code found, saved with the answer: which page it read, which toolkit it chose, and that toolkit's login type.
 * The list's table decides nothing a single quote could show, so this is a check by code, not a quote for the
 * second check to judge.
 */
export function listClaim(name: string, chosen: Known | null, matches: Known[], listRead: boolean, listSize: number): Claim {
  const p = shortProviderName(name);
  if (!chosen) {
    return codeClaim(
      matches.length === 0
        ? `Composio's list of ${listSize} toolkits (${TOOLKITS_PAGE_URL}) has no toolkit named ${p} and none whose name starts with ${p}.`
        : `Composio's list of ${listSize} toolkits (${TOOLKITS_PAGE_URL}) has no toolkit named ${p}, and ${matches.length} whose names start with ${p}: ${matches.map((m) => m.row.name).join(", ")}.`,
      TOOLKITS_LIST_URL,
      200,
      "",
    );
  }
  const row = chosen.row;
  const others = matches.filter((m) => m !== chosen).map((m) => m.row.name);
  const found = listRead
    ? `Composio's list of toolkits (${TOOLKITS_PAGE_URL}) has ${matches.length === 1 ? `one toolkit for ${p}: ${row.name}` : `${matches.length} toolkits for ${p}: ${[row.name, ...others].join(", ")}`}.`
    : `Composio's list of toolkits could not be read, but Composio has a page for ${row.name}.`;
  if (chosen.page) {
    const f = chosen.page.facts;
    const said = [f.authLine, f.managedLine].filter(Boolean).join("; ").replace(/\*\*/g, "");
    return codeClaim(
      `${found} Code read the ${row.name} page (${toolkitUrl(row)}): ${said || `Auth: ${row.auth.join(", ")}`}.`,
      toolkitUrl(row),
      200,
      [f.authLine, f.managedLine].filter(Boolean).join("\n"),
    );
  }
  return codeClaim(
    `${found} The list gives ${row.name} the login type ${row.auth.join(", ") || "none"} and Managed App ${row.managed === "yes" ? "Yes" : row.managed === "no" ? "No" : "not given"}. Its own page could not be read.`,
    TOOLKITS_LIST_URL,
    200,
    `| ${row.name} | \`${row.slug}\` | ${row.auth.join(", ")} | ${row.managed ?? "-"} |`,
  );
}

/** The slugs to try when the list could not be read: Composio's toolkit pages use underscores. */
function candidates(slug: string, name: string): string[] {
  const set = new Set([slug.replace(/-/g, "_"), slug.replace(/-/g, ""), name.toLowerCase().replace(/[^a-z0-9]/g, "")]);
  return [...set].filter(Boolean).slice(0, MAX_PAGE_READS);
}

const defaultGet: Getter = (url, accept) => safeGet(url, accept);

export async function checkComposio(ctx: RunContext, slug: string, name: string, get: Getter = defaultGet): Promise<ComposioCheck> {
  const read = async (url: string): Promise<{ status: number | null; body: string; finalUrl: string } | null> => {
    try {
      const r = await get(url);
      return { status: r.status, body: r.body, finalUrl: r.finalUrl };
    } catch {
      return { status: null, body: "", finalUrl: url };
    }
  };
  const record = (url: string, r: { status: number | null; body: string; finalUrl: string } | null, note: string | null) =>
    ctx.pageReads.push({ url, finalUrl: r?.status ? r.finalUrl : null, status: r?.status ?? null, chars: r?.body.length ?? 0, checkable: r?.status === 200, note, readBy: "composio_check" });

  // 1. Composio's list of every toolkit.
  const listRes = await read(TOOLKITS_LIST_URL);
  const rows = listRes?.status === 200 ? parseToolkitList(listRes.body) : null;
  record(TOOLKITS_LIST_URL, listRes, listRes?.status === 200 && !rows ? "The page did not have Composio's table of toolkits." : listRes?.status === null ? "Could not reach the page." : null);

  // 2. The matches, best first by what the list says. Without the list, the provider's likely toolkit pages.
  let matches: ToolkitMatch[];
  if (rows) {
    matches = rankMatches(matchToolkits(rows, slug, name));
    if (!matches.some((m) => m.choosable)) {
      // No toolkit, or only several whose names start with the provider's name (products such as "Google Ads").
      const productNames = matches.map((m) => m.row.name);
      const text = composioAnswerText("not_supported", name, null, productNames);
      return {
        answer: { managedOAuth: "no", toolkitUrl: null, answer: text, reasonsForOwnApp: [], claim: listClaim(name, null, matches.map((m) => ({ ...m, page: null })), true, rows.length), support: "not_supported", toolkit: null },
        toolkitText: null,
        providerLinks: [],
        redirectUri: null,
        relatedToolkits: matches.slice(0, MAX_MATCHES).map((m) => ({ name: m.row.name, url: toolkitUrl(m.row), sharedApp: m.row.managed === "yes", auth: m.row.auth })),
      };
    }
  } else {
    matches = candidates(slug, name).map((c) => ({ row: { name: shortProviderName(name), slug: c.toUpperCase(), path: c, auth: [], managed: null }, exact: true, choosable: true }));
  }

  // 3. The own pages of the best few, in parallel. A page's values replace the list's.
  const toRead = matches.filter((m) => m.choosable).slice(0, MAX_PAGE_READS);
  const reads = await Promise.all(toRead.map((m) => read(toolkitUrl(m.row))));
  let known: Known[] = matches.map((m) => ({ ...m, page: null }));
  toRead.forEach((m, i) => {
    const r = reads[i];
    const facts = r?.status === 200 ? parseToolkitPage(r.body) : null;
    const ok = !!facts?.auth;
    record(toolkitUrl(m.row), r, r?.status === null ? "Could not reach the page." : r?.status === 200 && !ok ? "The page did not say its login type." : null);
    if (!ok || !r || !facts) return;
    const k = known.find((x) => x.row === m.row)!;
    k.row = { ...m.row, name: rows ? m.row.name : (facts.title ?? m.row.name), slug: facts.slug ?? m.row.slug, auth: facts.auth!, managed: facts.managed };
    k.page = { body: r.body, finalUrl: r.finalUrl, facts };
  });
  // Without the list, only a page that was found is a toolkit.
  if (!rows) known = known.filter((k) => k.page);
  if (known.length === 0) {
    // Only reached when the list could not be read and no toolkit page was found.
    const tried = [TOOLKITS_LIST_URL, ...toRead.map((m) => toolkitUrl(m.row))];
    const c = claim(
      `Composio's list of toolkits could not be read during this run, and no Composio page for ${shortProviderName(name)} was found.`,
      null,
      null,
      null,
      `Tried: ${tried.join(", ")}`,
    );
    return {
      answer: { managedOAuth: "unknown", toolkitUrl: null, answer: composioAnswerText("unknown", name), reasonsForOwnApp: [], claim: c, support: "unknown", toolkit: null },
      toolkitText: null,
      providerLinks: [],
      redirectUri: null,
      relatedToolkits: [],
    };
  }
  known = rankMatches(known);
  const chosen = known[0];
  const route = routeOf(chosen.row);
  const oauthApp = route === "shared_app" || route === "own_app";
  const chosenUrl = toolkitUrl(chosen.row);
  const others = known.filter((k) => k !== chosen);

  // The OAuth toolkit's page goes to the agent as a lead, as before. Other routes give it no page: the guide is
  // about an OAuth app Composio cannot use for them.
  let toolkitText: string | null = null;
  let providerLinks: string[] = [];
  let redirectUri: string | null = null;
  if (oauthApp && chosen.page) {
    // Keep the page's images: Composio's toolkit pages show the provider's console screens step by step.
    const { text, images } = htmlToText(chosen.page.body, chosen.page.finalUrl);
    ctx.pages.set(chosenUrl, { url: chosenUrl, finalUrl: chosen.page.finalUrl, status: 200, title: null, text, checkable: true, note: null, images });
    toolkitText = text.slice(0, 12_000);
    providerLinks = extractLinks(chosen.page.body);
    redirectUri = redirectUriFrom(text);
  }
  const answerTool = { name: chosen.row.name, auth: chosen.row.auth, closest: !!chosen.closest };
  return {
    answer: {
      managedOAuth: route === "shared_app" ? "yes" : "no",
      // toolkitUrl stays the OAuth toolkit whose app the developer registers, so the steps and the pipeline treat
      // every other route as before: Composio cannot use the developer's own OAuth app.
      toolkitUrl: oauthApp ? chosenUrl : null,
      answer: composioAnswerText(route, name, answerTool, others.map((k) => k.row.name)),
      reasonsForOwnApp: [],
      claim: listClaim(name, chosen, known, !!rows, rows?.length ?? 0),
      support: route,
      toolkit: { name: chosen.row.name, slug: chosen.row.slug, url: chosenUrl, auth: chosen.row.auth, sharedApp: chosen.row.managed === "yes" },
    },
    toolkitText,
    providerLinks,
    redirectUri,
    // Every match but the OAuth toolkit at toolkitUrl, so a self-registering MCP toolkit stays where
    // lib/agent/registration.ts (selfRegisteringToolkit) looks for it.
    relatedToolkits: known
      .filter((k) => !(oauthApp && k === chosen))
      .slice(0, MAX_MATCHES)
      .map((k) => ({ name: k.row.name, url: toolkitUrl(k.row), sharedApp: k.row.managed === "yes", auth: k.row.auth })),
  };
}
