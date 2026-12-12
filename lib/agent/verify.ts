/**
 * Turns the agent's claims into stored claims with evidence labels computed by code.
 */
import { findQuote } from "../guide/quote-check";
import type { Claim, ClaimInput, Evidence, WrittenGuide } from "../guide/schema";
import type { RunContext } from "./context";

const MAX_EXTRA_FETCHES = 20;
const FETCH_CONCURRENCY = 5;

function isClaimInput(v: unknown): v is ClaimInput {
  return !!v && typeof v === "object" && "text" in v && "sourceUrl" in v && "quote" in v && "endpointUrl" in v;
}

/** Deep-map every claim object in a value. */
export function mapClaims<T>(value: T, fn: (c: ClaimInput) => unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => mapClaims(v, fn));
  if (isClaimInput(value)) return fn(value);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapClaims(v, fn)]));
  }
  return value;
}

export function collectClaims<T extends ClaimInput>(value: unknown): T[] {
  const out: T[] = [];
  mapClaims(value, (c) => {
    out.push(c as T);
    return c;
  });
  return out;
}

function evidenceFor(ctx: RunContext, c: ClaimInput, now: string): Evidence {
  const base = { checkedAt: now, excerpt: null, endpoint: null, note: null };
  if (c.endpointUrl) {
    const ep = ctx.findEndpointCheck(c.endpointUrl);
    if (ep) {
      return {
        ...base,
        label: "endpoint_checked",
        reason: "endpoint_response",
        endpoint: ep,
        note: ep.status !== null ? `GET returned HTTP ${ep.status}.` : `GET failed: ${ep.error}`,
      };
    }
  }
  if (!c.sourceUrl) return { ...base, label: "unverified", reason: "no_source" };
  if (!c.quote) return { ...base, label: "source_cited", reason: "no_quote", note: "No quote was given." };
  const page = ctx.findPage(c.sourceUrl);
  if (!page || !page.checkable) {
    return {
      ...base,
      label: "source_cited",
      reason: "page_not_checkable",
      note: page?.note ?? "The page could not be read.",
    };
  }
  const m = findQuote(page.text, c.quote);
  if (m.found) return { ...base, label: "quote_confirmed", reason: "quote_found", excerpt: m.excerpt };
  return { ...base, label: "source_cited", reason: "quote_not_found", note: "The page was readable, but the quote was not found on it word for word." };
}

/** Fetch cited pages the agent did not read itself, so their quotes can be checked too. */
async function fetchMissingPages(ctx: RunContext, claims: ClaimInput[]): Promise<void> {
  const urls = [...new Set(claims.filter((c) => c.sourceUrl && c.quote && !ctx.findPage(c.sourceUrl)).map((c) => c.sourceUrl!))].slice(
    0,
    MAX_EXTRA_FETCHES,
  );
  if (urls.length === 0) return;
  ctx.emit("verify", `Fetching ${urls.length} cited ${urls.length === 1 ? "page" : "pages"} the agent did not read itself`);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(FETCH_CONCURRENCY, urls.length) }, async () => {
      while (i < urls.length) {
        const url = urls[i++];
        await ctx.getPage(url, "verifier");
      }
    }),
  );
}

/** Replace em dashes in generated text (house style). Quotes are matched before this runs. */
function stripEmDashes<T>(v: T): T {
  if (typeof v === "string") return v.replace(/\s*\u2014\s*/g, ", ").replace(/\u2015/g, "-") as T;
  if (Array.isArray(v)) return v.map(stripEmDashes) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripEmDashes(x)])) as T;
  return v;
}

/** Label every claim. Returns the guide body with stored claims, and the flat claim list. */
export async function verifyClaims(ctx: RunContext, agentGuide: WrittenGuide): Promise<{ body: unknown; claims: Claim[] }> {
  const inputs = collectClaims(agentGuide);
  await fetchMissingPages(ctx, inputs);
  const withQuote = inputs.filter((c) => c.quote).length;
  ctx.emit("verify", `Checking ${withQuote} quotes against the pages`);
  const now = new Date().toISOString();
  let n = 0;
  const claims: Claim[] = [];
  const body = mapClaims(agentGuide, (c) => {
    const claim: Claim = { ...c, id: `c${++n}`, evidence: evidenceFor(ctx, c, now), check: null };
    claims.push(claim);
    return claim;
  });
  const found = claims.filter((c) => c.evidence.reason === "quote_found").length;
  const notCheckable = claims.filter((c) => c.evidence.reason === "page_not_checkable").length;
  ctx.emit("verify", `Quote check: ${found} of ${withQuote} found${notCheckable ? `, ${notCheckable} on pages with no readable text` : ""}`, {
    data: { found, total: withQuote, pageNotCheckable: notCheckable },
  });
  // Strip em dashes after matching. Claims in `claims` are the same objects as in `body`.
  const clean = stripEmDashes(body);
  const cleanClaims = collectClaims<Claim>(clean);
  return { body: clean, claims: cleanClaims };
}
