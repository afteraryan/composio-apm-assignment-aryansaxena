/**
 * Agent-friendly: our agent got at least one way of setting this provider up to work, in any way. That is any method
 * whose status is "worked": an app created by code (also for the MCP server only), or a sign-up that created an
 * account or registered an app, by any route.
 */
import { methodStatuses, type TryLine, type Walkthrough } from "./walkthrough";

/** The walkthrough's create-by-code try, when it opened and code found no problem with it. Null otherwise. */
export function createByCodeOpened(w: Pick<Walkthrough, "tries" | "problems"> | null | undefined): TryLine | null {
  if (!w) return null;
  const flagged = new Set(w.problems.map((p) => p.where));
  return w.tries.find((t) => t.kind === "create_by_code" && t.reached === "opened" && !flagged.has(`${t.kind} ${t.target}`)) ?? null;
}

/**
 * True when the guide's provider is agent-friendly: any method worked for our agent, the main route or any alternate
 * method, by code's check or by the agent's own report (walkthrough.methodResults). Aryan, 12 December 2026: any
 * success counts.
 */
export function agentFriendly(g: Parameters<typeof methodStatuses>[0]): boolean {
  return methodStatuses(g).some((m) => m.status === "worked") || agentReportedWorked(g).length > 0;
}

/** Names of the methods the agent itself reported as worked (walkthrough.methodResults). */
export function agentReportedWorked(g: Parameters<typeof methodStatuses>[0]): string[] {
  const results = (g.walkthrough as { methodResults?: { name: string; status: string }[] } | null | undefined)?.methodResults ?? [];
  return results.filter((r) => r.status === "worked").map((r) => r.name);
}
