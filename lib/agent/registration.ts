/**
 * Tries to create an OAuth app without signing in, when the provider publishes a registration address.
 *
 * Since 12 December 2026 the walkthrough agent decides when: it finds the address in what it reads and asks code to
 * register an app there for a method it names (registerFor). Code checks the facts before sending (registrationRefusal)
 * and writes the request itself, so nothing a web page or the agent says can change what is sent. checkRegistration,
 * where code also finds the address, is kept for scripts/check-provider.ts. The limits:
 *  - the address must come from a settings document on the provider's own domain, and be https on that domain;
 *  - the request is always the same harmless one (TEST_APP): no personal details, no secret asked for;
 *  - one attempt per provider, ever: the result is kept in data/registrations.json and reused;
 *  - at most DAILY_LIMIT new attempts a day on this server;
 *  - the client ID is never saved, and the test app is deleted when the provider allows it.
 * Set GUIDE_REGISTRATION=off to never send a request (saved results are still used).
 */
import { lookup } from "node:dns/promises";
import { promises as fs } from "node:fs";
import path from "node:path";
import { providerDomain, withoutRequest, type RegistrationCheck, type SettingsAddress } from "../guide/registration";

export { providerDomain };
import type { EndpointCheck } from "../guide/schema";
import { BOT_CHECK, plainText } from "./console-look";
import { assertPublicUrl, safeGet } from "./web";

export const DEFAULT_REDIRECT = "https://backend.composio.dev/api/v3/toolkits/auth/callback";
export const DAILY_LIMIT = 20;
const TIMEOUT_MS = 15_000;
const MAX_ANSWER = 50_000;

export const testApp = (redirectUri: string) => ({
  client_name: "OAuth setup guide test",
  redirect_uris: [redirectUri],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

export type Offer = { metadataUrl: string; endpoint: string; scopes: string[] };
export type Looked = SettingsAddress & { offer?: Offer; otherDomain?: string };

/**
 * What one settings address said. A page that is not a settings document (a 404, or the website's own HTML) is
 * a real answer: nothing is published there. Any other status, a bot check or broken JSON is no answer.
 */
export function readSettings(url: string, status: number, body: string, domains: string[]): Looked {
  const said = (answer: SettingsAddress["answer"], more: Partial<Looked> = {}): Looked => ({ url, answer, status, ...more });
  if (status === 404 || status === 410) return said("none");
  if (status !== 200) return said("no_answer");
  if (/^\s*</.test(body)) return said(BOT_CHECK.test(body) ? "no_answer" : "none");
  let j: Record<string, unknown> | null;
  try {
    j = JSON.parse(body) as Record<string, unknown> | null;
  } catch {
    return said("no_answer");
  }
  const endpoint = j?.registration_endpoint;
  if (typeof endpoint !== "string" || !endpoint) return said("none");
  if (!/^https:\/\//i.test(endpoint) || !domains.includes(providerDomain(endpoint) ?? "")) return said("offers", { otherDomain: endpoint });
  const scopes = Array.isArray(j?.scopes_supported) ? j.scopes_supported.filter((s): s is string => typeof s === "string") : [];
  return said("offers", { offer: { metadataUrl: url, endpoint, scopes } });
}

export const bare = (looked: Looked[]): SettingsAddress[] => looked.map(({ url, answer, status }) => ({ url, answer, status }));

/** The result when no usable registration address was found. "Not offered" needs a real answer, and no address that failed to answer. */
export function withoutOffer(looked: Looked[]): RegistrationCheck {
  const addresses = bare(looked);
  const other = looked.find((l) => l.otherDomain);
  if (other) return withoutRequest("not_checked", "other_domain", { addresses, metadataUrl: other.url, endpoint: plainText(other.otherDomain!) });
  const settled = addresses.some((a) => a.answer === "none") && !addresses.some((a) => a.answer === "no_answer");
  return settled ? withoutRequest("not_offered", null, { addresses }) : withoutRequest("no_clear_answer", "settings_unreachable", { addresses });
}

/** Is this registration for the provider's MCP server rather than its normal API? */
export function isMcpOnly(offer: Offer, grantedScope: unknown): boolean {
  if (/(^|[./])mcp([./]|$)/i.test(offer.endpoint.replace(/^https:\/\//, ""))) return true;
  const granted = typeof grantedScope === "string" ? grantedScope.split(/\s+/).filter(Boolean) : [];
  const scopes = granted.length ? granted : offer.scopes;
  return scopes.length > 0 && scopes.every((s) => /^mcp\b/i.test(s));
}

/** The provider's error in one short line. */
export function shortMessage(body: string): string | null {
  try {
    const j = JSON.parse(body) as { error?: unknown; error_description?: unknown; message?: unknown };
    return plainText([j.error_description, j.message, j.error].find((x): x is string => typeof x === "string") ?? "");
  } catch {
    return null;
  }
}

// --- Saved results --------------------------------------------------------

const file = () => path.join(process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data"), "registrations.json");
type Saved = Record<string, RegistrationCheck>;

export async function readRegistrations(): Promise<Saved> {
  try {
    return JSON.parse(await fs.readFile(file(), "utf8")) as Saved;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e; // A damaged file must not look like "never tried".
  }
}

async function save(domain: string, t: RegistrationCheck): Promise<void> {
  const all = { ...(await readRegistrations()), [domain]: t };
  const tmp = `${file()}.${process.pid}.tmp`;
  await fs.mkdir(path.dirname(file()), { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b))), null, 2) + "\n", "utf8");
  await fs.rename(tmp, file());
}

// --- The check ------------------------------------------------------------

async function readAllSettings(domains: string[], urls: (string | null | undefined)[], checks: EndpointCheck[]): Promise<Looked[]> {
  const known = [...urls, ...checks.map((c) => c.url)].flatMap((u) => {
    try {
      const h = new URL(u ?? "").host;
      return domains.includes(providerDomain(u) ?? "") ? [h] : [];
    } catch {
      return [];
    }
  });
  const hosts = [...new Set([...known, ...domains.flatMap((d) => [d, `www.${d}`, `api.${d}`, `auth.${d}`, `mcp.${d}`])])].slice(0, 16);
  return Promise.all(
    hosts.flatMap((h) =>
      ["oauth-authorization-server", "openid-configuration"].map(async (p): Promise<Looked> => {
        const url = `https://${h}/.well-known/${p}`;
        try {
          const r = await safeGet(url, "application/json");
          return readSettings(url, r.status, r.body, domains);
        } catch {
          // Some hosts are guesses. A host with no DNS entry does not exist, which is different from one that fails.
          const missing = await lookup(new URL(url).hostname).then(() => false, (e: NodeJS.ErrnoException) => e.code === "ENOTFOUND");
          return { url, answer: missing ? "no_site" : "no_answer", status: null };
        }
      }),
    ),
  );
}

const NO_REPLY = { result: "no_clear_answer", reason: "request_failed" } as const;

async function attempt(offer: Offer, redirectUri: string, addresses: SettingsAddress[]): Promise<RegistrationCheck> {
  const base = { reason: null, addresses, checkedAt: new Date().toISOString(), metadataUrl: offer.metadataUrl, endpoint: offer.endpoint, redirectUri, mcpOnly: isMcpOnly(offer, null), deleted: false };
  try {
    await assertPublicUrl(offer.endpoint);
    const res = await fetch(offer.endpoint, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": "oauth-guide-research/0.1" },
      body: JSON.stringify(testApp(redirectUri)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.text()).slice(0, MAX_ANSWER);
    let j: Record<string, unknown> = {};
    try {
      j = (JSON.parse(body) ?? {}) as Record<string, unknown>;
    } catch {
      // Not JSON: handled below as refused or no clear answer.
    }
    if (res.ok && typeof j.client_id === "string") {
      return { ...base, result: "allowed", status: res.status, message: null, mcpOnly: isMcpOnly(offer, j.scope), deleted: await remove(offer, j) };
    }
    // A rate limit or a server error says nothing about whether the provider allows this.
    const refused = res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408;
    return { ...base, ...(refused ? { result: "refused" } : NO_REPLY), status: res.status, message: shortMessage(body) };
  } catch {
    return { ...base, ...NO_REPLY, status: null, message: null };
  }
}

/** Delete the test app, when the provider returned an address and a token for that (RFC 7592). */
async function remove(offer: Offer, j: Record<string, unknown>): Promise<boolean> {
  const uri = j.registration_client_uri;
  const token = j.registration_access_token;
  if (typeof uri !== "string" || typeof token !== "string") return false;
  try {
    if (new URL(uri).origin !== new URL(offer.endpoint).origin) return false;
    await assertPublicUrl(uri);
    const r = await fetch(uri, { method: "DELETE", redirect: "manual", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Composio's toolkit for the provider's MCP server, when Composio's own page says it registers itself (DCR_OAUTH). */
export async function selfRegisteringToolkit(related: { name: string; url: string }[]): Promise<{ name: string; url: string } | undefined> {
  const t = related.find((r) => / MCP$/i.test(r.name));
  if (!t) return undefined;
  const page = await safeGet(`${t.url}.md`, "text/markdown,text/plain;q=0.9").catch(() => null);
  return page?.status === 200 && /\*\*Auth:\*\*[^\n]*\bDCR_OAUTH\b/.test(page.body) ? { name: t.name, url: t.url } : undefined;
}

/** Send the one request for a provider, unless the daily number is reached, and keep its result. */
async function sendOnce(offer: Offer, saved: Saved, redirectUri: string, addresses: SettingsAddress[]): Promise<RegistrationCheck> {
  const today = new Date().toISOString().slice(0, 10);
  if (Object.values(saved).filter((t) => t.checkedAt.startsWith(today)).length >= DAILY_LIMIT) {
    return withoutRequest("not_checked", "daily_limit", { addresses, metadataUrl: offer.metadataUrl, endpoint: offer.endpoint, mcpOnly: isMcpOnly(offer, null) });
  }
  const t = await attempt(offer, redirectUri, addresses);
  await save(providerDomain(offer.endpoint)!, t);
  return t;
}

/** Plain form of an address for comparing: no hash, no last slash, the host in lower case. */
export function addressKey(u: string): string | null {
  try {
    const x = new URL(u.trim());
    if (x.protocol !== "https:" && x.protocol !== "http:") return null;
    return `${x.protocol}//${x.host.toLowerCase()}${x.pathname.replace(/\/+$/, "")}${x.search}`;
  } catch {
    return null;
  }
}

/** The addresses written in a text, each in its plain form (addressKey). */
export function addressesIn(text: string): string[] {
  const found = [...text.matchAll(/https?:\/\/[^\s"'<>()[\]{}\\`]+/g)].map((m) => addressKey(m[0].replace(/[.,;:!?]+$/, "")));
  return [...new Set(found.filter((a): a is string => !!a))];
}

/**
 * Why code refuses the agent's request to register an app at an address, or null when it may be sent. The address must
 * be https, on the provider's own domain, and written in a page or settings file the agent read in this run; and the
 * agent may ask once per run (the provider's one request ever is kept in registrations.json).
 */
export function registrationRefusal(a: { address: string; domains: string[]; seen: Set<string>; askedBefore: boolean }): string | null {
  if (a.askedBefore) return "Refused: you already asked once in this walkthrough. Each provider gets one registration request.";
  const key = addressKey(a.address);
  if (!key || !/^https:/i.test(key)) return "Refused: the registration address must be a full https address.";
  if (!a.domains.includes(providerDomain(key) ?? "")) return `Refused: ${a.address} is not on the provider's own domain (${a.domains.join(", ") || "none known"}).`;
  if (!a.seen.has(key)) return "Refused: that address does not appear in any page or settings file you read in this walkthrough. Read the page that gives it first, then ask again with the address exactly as written there.";
  return null;
}

/** The saved result for one of these domains (the provider was asked before), or null. */
export async function savedRegistration(domains: string[]): Promise<RegistrationCheck | null> {
  const saved = await readRegistrations().catch(() => ({}) as Saved);
  const hit = domains.find((d) => saved[d]);
  return hit ? saved[hit] : null;
}

/**
 * Register an app at the address the agent found, after registrationRefusal passed. Returns the saved result when the
 * provider was asked before (no new request). Never throws. The client ID is never kept.
 */
export function registerFor(p: { offer: Offer; domains: string[]; redirectUri: string; addresses: SettingsAddress[] }): Promise<RegistrationCheck> {
  const run = async (): Promise<RegistrationCheck> => {
    const saved = await readRegistrations();
    const hit = p.domains.find((d) => saved[d]);
    if (hit) return saved[hit];
    if (process.env.GUIDE_REGISTRATION === "off") return withoutRequest("not_checked", "switched_off", { metadataUrl: p.offer.metadataUrl, endpoint: p.offer.endpoint });
    return sendOnce(p.offer, saved, p.redirectUri, p.addresses);
  };
  const next = queue.then(run).catch((e) => {
    console.warn("The registration request broke:", e);
    return withoutRequest("not_checked", "check_broke");
  });
  queue = next;
  return next;
}

/** One check at a time in this process, so two visitors cannot both be "first" for a provider. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * The saved result for this provider, or the result of a new check. Never throws.
 * Only a check that sent a request is kept in registrations.json, so every other result leaves the one attempt unused.
 */
export function checkRegistration(p: { urls: (string | null | undefined)[]; checks: EndpointCheck[]; redirectUri: string | null }, readAll = readAllSettings): Promise<RegistrationCheck> {
  const run = async (): Promise<RegistrationCheck> => {
    const domains = [...new Set(p.urls.map(providerDomain).filter((d): d is string => d !== null))];
    if (domains.length === 0) return withoutRequest("not_checked", "no_provider_site");
    const saved = await readRegistrations();
    const hit = domains.find((d) => saved[d]);
    if (hit) return saved[hit];
    if (process.env.GUIDE_REGISTRATION === "off") return withoutRequest("not_checked", "switched_off");
    const looked = await readAll(domains, p.urls, p.checks);
    const offers = looked.flatMap((l) => l.offer ?? []);
    // The normal API's address is the more useful one to a developer, so it gets the single attempt.
    const offer = offers.find((o) => !isMcpOnly(o, null)) ?? offers[0];
    if (!offer) return withoutOffer(looked);
    return sendOnce(offer, saved, p.redirectUri ?? DEFAULT_REDIRECT, bare(looked));
  };
  const next = queue.then(run).catch((e) => {
    console.warn("The registration check broke:", e);
    return withoutRequest("not_checked", "check_broke");
  });
  queue = next;
  return next;
}
