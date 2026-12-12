/**
 * What kind of support Composio gives a provider, from Composio's public list of OAuth apps (read by code).
 * - shared_app: Composio has its own approved app; the developer can skip registering one (or bring their own).
 * - own_app: Composio connects the provider, but the developer must register their own app.
 * - not_supported: Composio cannot connect the provider.
 * - other_route: Composio cannot connect the provider's OAuth app, but has another toolkit for it (for example an MCP).
 * - unknown: Composio's list could not be read during the run.
 */
import type { ComposioAnswer } from "./schema";

export type ComposioSupport = "shared_app" | "own_app" | "not_supported" | "other_route" | "unknown";

export function composioSupport(c: Pick<ComposioAnswer, "managedOAuth" | "toolkitUrl" | "relatedToolkits">): ComposioSupport {
  if (c.managedOAuth === "yes") return "shared_app";
  if (c.managedOAuth === "no") return c.toolkitUrl ? "own_app" : (c.relatedToolkits ?? []).length > 0 ? "other_route" : "not_supported";
  return "unknown";
}

export const COMPOSIO_SUPPORT_TEXT: Record<ComposioSupport, string> = {
  shared_app: "Shared app available",
  own_app: "Bring your own app",
  not_supported: "Not supported",
  other_route: "Other route",
  unknown: "Not checked",
};
