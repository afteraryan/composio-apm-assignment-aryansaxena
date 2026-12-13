/**
 * What kind of support Composio gives a provider, from Composio's public list of toolkits (read by code in
 * lib/agent/composio.ts). The kinds follow the order code uses to choose a toolkit:
 * - shared_app: an OAuth toolkit with Composio's own approved app; the developer can skip registering one (or bring their own).
 * - own_app: an OAuth toolkit without a shared app: the developer registers their own app and adds it to Composio.
 * - self_registers: a toolkit whose OAuth registers itself (DCR_OAUTH, usually an MCP server): no app to make.
 * - api_key: an API key toolkit: each user gives their own key, there is no OAuth.
 * - other_login: a toolkit with another login type (for example a username and password).
 * - not_supported: Composio has no toolkit for the provider.
 * - other_route: only for guides written before 13 December 2026: no OAuth toolkit, but another toolkit for the provider.
 * - unknown: Composio's list could not be read during the run.
 */
import type { ComposioAnswer } from "./schema";

/** Kept here, not in schema.ts, so pages can import it without the schema library. */
export const COMPOSIO_SUPPORT_KINDS = ["shared_app", "own_app", "self_registers", "api_key", "other_login", "not_supported", "other_route", "unknown"] as const;

export type ComposioSupport = (typeof COMPOSIO_SUPPORT_KINDS)[number];

export function composioSupport(c: Pick<ComposioAnswer, "managedOAuth" | "toolkitUrl" | "relatedToolkits" | "support">): ComposioSupport {
  if (c.support) return c.support;
  // Guides written before 13 December 2026, from Composio's list of OAuth apps only.
  if (c.managedOAuth === "yes") return "shared_app";
  if (c.managedOAuth === "no") return c.toolkitUrl ? "own_app" : (c.relatedToolkits ?? []).length > 0 ? "other_route" : "not_supported";
  return "unknown";
}

export const COMPOSIO_SUPPORT_TEXT: Record<ComposioSupport, string> = {
  shared_app: "Shared app available",
  own_app: "Bring your own app",
  self_registers: "Registers itself, no app to make",
  api_key: "API key, not OAuth",
  other_login: "Another login type",
  not_supported: "Not supported",
  other_route: "Other route",
  unknown: "Not checked",
};

/** Login types as Composio writes them (for example BASIC), in plain words. */
const LOGIN_WORDS: Record<string, string> = {
  BASIC: "a username and password",
  BASIC_WITH_JWT: "a username and password with a signed token",
  BEARER_TOKEN: "a bearer token",
  NO_AUTH: "no login",
  S2S_OAUTH2: "server-to-server OAuth, which connects one account of your own",
  GOOGLE_SERVICE_ACCOUNT: "a Google service account",
  SAML: "SAML single sign-on",
};

export function loginWords(auth: string[]): string {
  const words = auth.map((a) => LOGIN_WORDS[a] ?? a.toLowerCase().replace(/_/g, " "));
  return words.length > 0 ? [...new Set(words)].join(" or ") : "a login type our check does not know";
}
