/**
 * Agent-friendly: our agent got an OAuth app for the provider's main API, the thing the guide is about. Any other
 * success (a client ID for the MCP server only, an account, a personal token, a plugin) is not enough (Aryan,
 * 14 December 2026: 11 of 15 badges came from those, so the badge did not mean the guide's app could be made).
 */
import { PLAYERS, isPrimary, methodStatuses, type TryLine, type Walkthrough } from "./walkthrough";

/** The walkthrough's create-by-code try, when it opened and code found no problem with it. Null otherwise. */
export function createByCodeOpened(w: Pick<Walkthrough, "tries" | "problems"> | null | undefined): TryLine | null {
  if (!w) return null;
  const flagged = new Set(w.problems.map((p) => p.where));
  return w.tries.find((t) => t.kind === "create_by_code" && t.reached === "opened" && !flagged.has(`${t.kind} ${t.target}`)) ?? null;
}

type BadgeFacts = Parameters<typeof methodStatuses>[0];

/** A method name that says it is an MCP server: what it registers is for that server, not the main API. */
const MCP_NAME = /\bmcp\b/i;

/**
 * The ways our agent got an OAuth app for the main API, by method name as methodStatuses gives them. Counted:
 *  - code's open registration, when the provider allowed it and not for the MCP server only;
 *  - a method where code saw the new app's client ID on the page ("App registered"), unless it is an MCP server;
 *  - the primary method (the guide's own steps) when the agent itself reports it worked.
 * Not counted: an account alone, a personal token, an MCP-only client, any other method the agent reports as worked.
 */
export function agentFriendlyWays(g: BadgeFacts): string[] {
  const out: string[] = [];
  const add = (n: string) => !out.includes(n) && out.push(n);
  const r = g.registration;
  for (const m of methodStatuses(g)) {
    if (m.status !== "worked") continue;
    if (m.name === PLAYERS.create_by_code) {
      if (r?.result === "allowed" && !r.mcpOnly) add(m.name);
    } else if (m.label === "App registered" && (isPrimary(m.name) || !MCP_NAME.test(m.name))) add(m.name);
  }
  if (agentReportedWorked(g).some((n) => isPrimary(n))) add(PLAYERS.primary);
  return out;
}

/** True when our agent got an OAuth app for the provider's main API (agentFriendlyWays). */
export function agentFriendly(g: BadgeFacts): boolean {
  return agentFriendlyWays(g).length > 0;
}

/**
 * True when our agent got an OAuth app by following the guide's own main steps (the primary method). These guides come
 * first on the home page with a gold star (Aryan, 14 December 2026).
 */
export function mainMethodWorked(g: BadgeFacts): boolean {
  return agentFriendlyWays(g).includes(PLAYERS.primary);
}

/**
 * True when the only app code could create is a client for the provider's MCP server: it works with that server's
 * tools only, not with the main API, so it is shown apart from the badge.
 */
export function mcpServerOnly(g: BadgeFacts): boolean {
  const r = g.registration;
  return !agentFriendly(g) && r?.result === "allowed" && r.mcpOnly;
}

/** Names of the methods the agent itself reported as worked (walkthrough.methodResults). */
export function agentReportedWorked(g: BadgeFacts): string[] {
  const results = (g.walkthrough as { methodResults?: { name: string; status: string }[] } | null | undefined)?.methodResults ?? [];
  return results.filter((r) => r.status === "worked").map((r) => r.name);
}
