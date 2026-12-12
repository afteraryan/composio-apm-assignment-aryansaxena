/**
 * Finds a provider's authorize and token URL by code. Many OAuth servers publish them in a small public file
 * (/.well-known/oauth-authorization-server or /.well-known/openid-configuration) that no docs page links to, so a search
 * finds them only by luck. A developer needs both URLs when Composio cannot connect the provider.
 */
import type { RunContext } from "./context";
import { safeGet } from "./web";

const PATHS = ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"];
/** Names that OAuth servers commonly have, best first. */
const PREFIXES = ["oauth2", "oauth", "auth", "login", "accounts", "account", "id", "api", "app", "www", ""];
const MAX_HOSTS = 16;
const WAIT_MS = 8_000;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "acme.com" from docs.acme.com, "acme.co.uk" from www.acme.co.uk. */
function siteOf(host: string): string {
  const p = host.split(".");
  const two = p.length > 2 && p[p.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(p[p.length - 2]);
  return p.slice(two ? -3 : -2).join(".");
}

/** The hosts to ask: the usual names on the provider's own site, and its auth hosts that a page read names. */
export function metadataHosts(name: string, website: string | null, pages: { url: string; text: string }[]): string[] {
  const hostOf = (u: string) => (URL.canParse(u) ? new URL(u).hostname : "");
  const read = pages.map((p) => hostOf(p.url)).filter(Boolean);
  const site = website ? siteOf(hostOf(website)) : read.map(siteOf).find((s) => norm(s.split(".")[0]) === norm(name.replace(/\(.*\)/, "")));
  if (!site) return [];
  const named = new Set<string>();
  for (const p of pages) for (const m of p.text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) if (siteOf(m[1].toLowerCase()) === site) named.add(m[1].toLowerCase());
  // An MCP server has its own OAuth server, and a sandbox is not where real users sign in.
  const usable = (h: string) => !/(^|[.-])(mcp|sandbox|staging|test|dev)([.-]|$)/.test(h);
  const auth = [...named].filter((h) => /oauth|auth|login|account|^id\./.test(h));
  return [...new Set([...auth, ...PREFIXES.map((x) => (x ? `${x}.${site}` : site))])].filter(usable).slice(0, MAX_HOSTS);
}

export type OauthMetadata = { url: string; authorizeUrl: string; tokenUrl: string };

/** Ask every host at once and take the first, in order, that publishes both URLs on its own site. */
export async function findOauthMetadata(ctx: RunContext, name: string, website: string | null): Promise<OauthMetadata | null> {
  const pages = [...new Set(ctx.pages.values())].map((p) => ({ url: p.finalUrl ?? p.url, text: p.text }));
  const urls = metadataHosts(name, website, pages).flatMap((h) => PATHS.map((p) => `https://${h}${p}`));
  const ask = async (url: string) => {
    const r = await safeGet(url, "application/json").catch(() => null);
    if (!r || r.status !== 200) return null;
    try {
      const j = JSON.parse(r.body) as { authorization_endpoint?: unknown; token_endpoint?: unknown };
      const [a, t] = [j.authorization_endpoint, j.token_endpoint];
      if (typeof a !== "string" || typeof t !== "string" || !URL.canParse(a) || !URL.canParse(t)) return null;
      if (siteOf(new URL(a).hostname) !== siteOf(new URL(url).hostname)) return null;
      return { url, authorizeUrl: a, tokenUrl: t, status: r.status, contentType: r.contentType || null, body: r.body };
    } catch {
      return null;
    }
  };
  const late = new Promise<null>((done) => setTimeout(() => done(null), WAIT_MS).unref());
  const hit = (await Promise.all(urls.map((u) => Promise.race([ask(u), late])))).find(Boolean);
  if (!hit) return null;
  if (!ctx.findEndpointCheck(hit.url))
    ctx.endpointChecks.push({ url: hit.url, status: hit.status, contentType: hit.contentType, bodyExcerpt: hit.body.slice(0, 600), error: null, checkedAt: new Date().toISOString() });
  return { url: hit.url, authorizeUrl: hit.authorizeUrl, tokenUrl: hit.tokenUrl };
}

/** The lines that hand the two URLs to the writer. */
export const metadataNote = (m: OauthMetadata) =>
  [
    "",
    `Code read the provider's public OAuth server metadata at ${m.url}. It gives this authorize URL: ${m.authorizeUrl} and this token URL: ${m.tokenUrl}.`,
    `Unless the provider's docs name other addresses for this kind of app, give both in the step where the developer builds the OAuth flow, each in its own paste field. Prove each with a claim of that step that says the metadata lists it, with endpointUrl set to ${m.url} and sourceUrl and quote null. Then do not list these addresses under couldNotVerify.`,
  ].join("\n");
