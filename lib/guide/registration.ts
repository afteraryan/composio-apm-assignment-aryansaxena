/**
 * The registration check: can software create an OAuth app with this provider without anyone signing in
 * (open dynamic client registration, RFC 7591)? This file holds what is saved. lib/agent/registration.ts sends the
 * request. Since 12 December 2026 the walkthrough agent decides to send it: it finds the registration address in what
 * it reads, names the method it belongs to, and code checks the facts before sending (lib/agent/registration.ts).
 */
import { z } from "zod";

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export const REGISTRATION_RESULTS = {
  allowed: "the provider returned a client ID",
  refused: "the provider answered our request with a 4xx error",
  not_offered: "the settings addresses answered, and none names a registration address",
  no_clear_answer: "nothing that came back settles it",
  not_checked: "no registration request was sent",
} as const;

/** Why the result is "no clear answer" (the first two) or "not checked" (the rest). */
export const REGISTRATION_REASONS = {
  settings_unreachable: "some settings addresses timed out, blocked us or gave an error",
  request_failed: "the registration address gave no usable answer",
  switched_off: "registration requests are switched off on this server",
  daily_limit: "this server had already sent its daily number of registration requests",
  other_domain: "the registration address is not a secure address on the provider's own domain",
  no_provider_site: "the guide has no website of the provider's own",
  no_oauth: "the provider has no OAuth",
  oauth_unknown: "no page from the provider says whether it offers OAuth",
  provider_not_found: "no such provider was found",
  research_unfinished: "the research did not finish",
  check_broke: "the check itself broke",
  agent_found_none: "our walkthrough agent found no registration address in what it read",
  agent_did_not_send: "our walkthrough agent found a registration address but did not use it",
  no_walkthrough: "our walkthrough agent did not run",
} as const;
export type RegistrationReason = keyof typeof REGISTRATION_REASONS;

const SettingsAddressSchema = z.object({
  url: z.string(),
  /** offers: names a registration address. none: answered without one. no_site: no such host. no_answer: timed out, blocked us or gave an error. */
  answer: z.enum(["offers", "none", "no_site", "no_answer"]),
  status: z.number().nullable(),
});
export type SettingsAddress = z.infer<typeof SettingsAddressSchema>;

export const RegistrationCheckSchema = z.object({
  result: z.enum(keys(REGISTRATION_RESULTS)),
  reason: z.enum(keys(REGISTRATION_REASONS)).nullable(),
  /** The settings addresses that were checked. Attempts made on 10 December 2026 kept only the one that named the registration address. */
  addresses: z.array(SettingsAddressSchema),
  checkedAt: z.string(),
  /** The provider's settings document that names a registration address, and that address. Null when none was found. */
  metadataUrl: z.string().nullable(),
  endpoint: z.string().nullable(),
  /** HTTP status of the registration request. Null when none was sent or it got no answer. */
  status: z.number().nullable(),
  /** The provider's own error text, shortened. */
  message: z.string().nullable(),
  /** The redirect address we asked for. Null when no request was sent. */
  redirectUri: z.string().nullable(),
  /** True when the address, or every permission it offers, is for the provider's MCP server. */
  mcpOnly: z.boolean(),
  /** True when the provider let our code delete the test app afterwards, and it did. */
  deleted: z.boolean(),
  /** Composio's own toolkit that registers itself with this provider, so the developer needs no client ID or secret. */
  composioToolkit: z.object({ name: z.string(), url: z.string() }).optional(),
  /**
   * The method the walkthrough agent named (by number) when it asked code to send the request: "primary" for the guide's
   * own route ("Sign up" in older results, read as "primary" on load), else the alternate method's name. Missing for results from before 12 December 2026,
   * and for a result saved earlier for this provider and reused.
   */
  method: z.string().nullable().optional(),
  /** Set by hand, only when a person then connected an account to the app: what worked. */
  personTest: z.object({ date: z.string(), text: z.string() }).optional(),
});
export type RegistrationCheck = z.infer<typeof RegistrationCheckSchema>;

/** Hosts where anyone can publish a page, so a page there is never "the provider's own domain". */
const SHARED = /(^|\.)(github\.io|gitbook\.io|readme\.io|vercel\.app|netlify\.app|pages\.dev|workers\.dev|herokuapp\.com|notion\.site|web\.app|fly\.dev|onrender\.com|myshopify\.com|wordpress\.com|blogspot\.com)$/;

/** Registrable domain, approximated: the last two labels, or three for names like example.co.uk. Null for shared hosts. */
export function providerDomain(url: string | null | undefined): string | null {
  try {
    const host = new URL(url ?? "").hostname.toLowerCase();
    if (SHARED.test(host) || !/[a-z]/.test(host.split(".").at(-1) ?? "")) return null;
    const parts = host.split(".");
    if (parts.length < 2) return null;
    const three = parts.length > 2 && parts.at(-1)!.length === 2 && /^(co|com|net|org|gov|ac|edu)$/.test(parts.at(-2)!);
    return parts.slice(three ? -3 : -2).join(".");
  } catch {
    return null;
  }
}

/** A result for which no registration request was sent. */
export function withoutRequest(result: "not_offered" | "no_clear_answer" | "not_checked", reason: RegistrationReason | null, found: Partial<RegistrationCheck> = {}): RegistrationCheck {
  return { result, reason, addresses: [], checkedAt: new Date().toISOString(), metadataUrl: null, endpoint: null, status: null, message: null, redirectUri: null, mcpOnly: false, deleted: false, ...found };
}

/** One line for the run log and the command line. */
export function registrationLine(r: RegistrationCheck): string {
  const why = r.reason ? REGISTRATION_REASONS[r.reason] : REGISTRATION_RESULTS[r.result];
  return `Creating an app without signing in: ${r.result.replaceAll("_", " ")}${r.mcpOnly ? ", for the MCP server only" : ""} (${why})`;
}
