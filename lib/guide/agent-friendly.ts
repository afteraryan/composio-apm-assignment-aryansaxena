/**
 * Agent-friendly: our agent got an OAuth app for the provider's main API, the thing the guide is about. Any other
 * success (a client ID for the MCP server only, an account, a personal token, a plugin) is not enough (Aryan,
 * 14 December 2026: 11 of 15 badges came from those, so the badge did not mean the guide's app could be made).
 */
import { PLAYERS, accountStep, agentVerifiedSteps, isPrimary, methodStatuses, type TryLine, type Walkthrough } from "./walkthrough";
import type { Guide } from "./schema";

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

/** The step results that show "Agent stopped" on the guide page (GuideBody's STOP_REASON). */
const STOP_REACHED = new Set(["sign_in", "bot_check", "broken", "needs_account"]);

/**
 * The guide's steps (numbers in the saved guide's order) that the guide page tags "Agent stopped", by the same three
 * rules GuideBody uses to build each step's tag:
 *  1. the sign-up agent was stopped (a person was needed, or the email was refused) at a step it did not finish;
 *  2. otherwise, the walkthrough's own stop step, when it ended on a sign-in, a bot check, a broken page or an account;
 *  3. the main method needed an account and did not finish: its account step, when code stopped nothing else.
 * A step our agent did (agentVerifiedSteps) never counts as stopped.
 */
export function stoppedSteps(g: Pick<Guide, "steps" | "walkthrough" | "registration" | "provider">): number[] {
  const w = g.walkthrough;
  if (!w) return [];
  const n = g.steps.length;
  const inRange = (k: number | null | undefined): k is number => !!k && k >= 1 && k <= n;
  const done = new Set(agentVerifiedSteps(g).map((d) => d.step));
  const state = new Map<number, "done" | "stopped">();
  const su = w.signUp;
  const signedUp = su?.outcome === "account_created" || su?.outcome === "app_created";
  const account = signedUp ? accountStep(g.steps) : null;
  if (inRange(account) && done.has(account)) state.set(account, "done");
  // 1. Where the sign-up agent was stopped, with a reason the page can name.
  const blockedAt = su && (su.outcome === "needs_person" || su.outcome === "email_refused") ? (su.stoppedAtStep ?? accountStep(g.steps)) : null;
  if (inRange(blockedAt) && (su!.outcome === "email_refused" || su!.stop) && state.get(blockedAt) !== "done") state.set(blockedAt, "stopped");
  // 2. The walkthrough's own stop step; a step our agent did is done instead.
  for (const s of w.steps ?? []) {
    if (!inRange(s.number) || s.number === account) continue;
    if (done.has(s.number)) state.set(s.number, "done");
    else if (!blockedAt && s.number === w.stoppedAtStep && STOP_REACHED.has(s.reached)) state.set(s.number, "stopped");
  }
  // 3. The main method needed an account it did not have, and code stopped nothing on the sign-up.
  const p = w.primaryWithoutSigningIn;
  if (p && !p.finished && inRange(p.accountStep) && p.pageNote?.trim() && !su?.stop && !state.has(p.accountStep)) state.set(p.accountStep, "stopped");
  return [...state].filter(([, v]) => v === "stopped").map(([k]) => k).sort((a, b) => a - b);
}

/**
 * True when our agent got an OAuth app by following the guide's own main steps (the primary method) and no step of
 * them says "Agent stopped". The guide page marks its Steps heading by this, and the home page gives these guides
 * first place and a gold star (Aryan, 14 December 2026: Granola got the star while its step 4 said "Agent stopped").
 */
export function mainMethodWorked(g: BadgeFacts & Pick<Guide, "steps" | "walkthrough" | "registration" | "provider">): boolean {
  return agentFriendlyWays(g).includes(PLAYERS.primary) && stoppedSteps(g).length === 0;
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
