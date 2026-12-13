/**
 * Finds a provider's authorize and token URL by code. Many OAuth servers publish them in a small public file
 * (/.well-known/oauth-authorization-server or /.well-known/openid-configuration) that no docs page links to, so a search
 * finds them only by luck. A developer needs both URLs when Composio cannot connect the provider.
 */
import { oauthFileOf, type OauthFile, type RunContext } from "./context";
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
  // A sandbox is not where real users sign in. An MCP server's own OAuth server is kept: for some providers it is the
  // only one a developer can register with (Granola, 12 December 2026), and the writer chooses among all of them.
  const usable = (h: string) => !/(^|[.-])(sandbox|staging|test|dev)([.-]|$)/.test(h);
  const auth = [...named].filter((h) => /oauth|auth|login|account|mcp|^id\./.test(h));
  return [...new Set([...auth, ...PREFIXES.map((x) => (x ? `${x}.${site}` : site))])].filter(usable).slice(0, MAX_HOSTS);
}

/**
 * Asks every host at once and keeps every settings file that answers on the provider's own site, as evidence for the
 * writer (ctx.oauthFiles and an endpoint check each). It decides nothing: before 13 December 2026 it kept the first that
 * answered and the writer had to paste its two addresses, which gave Granola's guide the addresses of the wrong one of
 * its two servers. Returns how many files it added.
 */
export async function findOauthMetadata(ctx: RunContext, name: string, website: string | null): Promise<number> {
  const pages = [...new Set(ctx.pages.values())].map((p) => ({ url: p.finalUrl ?? p.url, text: p.text }));
  const urls = metadataHosts(name, website, pages).flatMap((h) => PATHS.map((p) => `https://${h}${p}`));
  const ask = async (url: string) => {
    const r = await safeGet(url, "application/json").catch(() => null);
    if (!r || r.status !== 200) return null;
    const file = oauthFileOf(url, r.body);
    // Addresses on another site are not the provider's own server.
    const own = (u: string | null) => !u || siteOf(new URL(u).hostname) === siteOf(new URL(url).hostname);
    if (!file || !own(file.authorize) || !own(file.token)) return null;
    return { file, status: r.status, contentType: r.contentType || null, body: r.body };
  };
  const late = new Promise<null>((done) => setTimeout(() => done(null), WAIT_MS).unref());
  const hits = (await Promise.all(urls.map((u) => Promise.race([ask(u), late])))).filter((x): x is NonNullable<typeof x> => !!x);
  let added = 0;
  for (const hit of hits) {
    // The same server answers at several names (oauth. and auth. of one site): one file per issuer is enough.
    const same = [...ctx.oauthFiles.values()].some((f) => f.url === hit.file.url || (f.issuer && f.issuer === hit.file.issuer && f.authorize === hit.file.authorize));
    if (same) continue;
    ctx.oauthFiles.set(hit.file.url, hit.file);
    if (!ctx.findEndpointCheck(hit.file.url))
      ctx.endpointChecks.push({ url: hit.file.url, status: hit.status, contentType: hit.contentType, bodyExcerpt: hit.body.slice(0, 600), error: null, checkedAt: new Date().toISOString() });
    added++;
  }
  return added;
}

/** The lines that give the writer every OAuth settings file read in this run, as evidence; empty when there is none. */
export function metadataNote(files: OauthFile[]): string {
  if (files.length === 0) return "";
  const line = (f: OauthFile) =>
    `- ${f.url}: server ${f.issuer ?? "not named"}; authorize URL ${f.authorize ?? "none"}; token URL ${f.token ?? "none"}; registration address ${f.registration ?? "none"}.`;
  return [
    "",
    `These are the provider's public OAuth server settings files read in this run, with what each lists:`,
    ...files.map(line),
    `A provider can have more than one OAuth server. Give the developer the addresses of the server that serves the route your steps describe, as the provider's docs describe it. Prove each address you give with a claim of that step that says the file lists it, with endpointUrl set to that file and sourceUrl and quote null; such an address does not go under couldNotVerify.`,
  ].join("\n");
}
