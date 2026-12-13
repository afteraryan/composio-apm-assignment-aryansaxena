import { FACT_KEYS, type Guide, type GuideOutcome } from "./schema";

/** The kind of result a saved guide is. Old files without the field count as "guide". */
export function outcomeOf(g: Pick<Guide, "outcome">): GuideOutcome {
  return g.outcome ?? "guide";
}

/** True when the guide has no OAuth route to follow: the provider has no OAuth, or nobody could find out whether it has. */
export function hasNoOauthSteps(g: Pick<Guide, "status">): boolean {
  return g.status === "no_oauth" || g.status === "oauth_unknown";
}

/**
 * The status of a finished run's guide, from the writer's OAuth answer. "unknown", or any answer but "no" with no steps
 * at all, is oauth_unknown: a page with no steps must never read as a normal guide (Goibibo, 13 December 2026).
 */
export function finishedStatus(supported: "yes" | "no" | "unknown", steps: number): "complete" | "no_oauth" | "oauth_unknown" {
  if (supported === "no") return "no_oauth";
  if (supported === "unknown" || steps === 0) return "oauth_unknown";
  return "complete";
}

/**
 * Decide the outcome when a run finishes. The agent's explicit providerFound signal decides when present.
 * Old records have no signal: a result where the agent finished but every answer is unknown and no steps exist
 * means it found no such provider (fallback heuristic).
 */
export function deriveOutcome(g: Pick<Guide, "status" | "oauth" | "facts" | "steps"> & Partial<Pick<Guide, "providerFound">>): GuideOutcome {
  if (g.status === "incomplete") return "incomplete";
  if (g.providerFound) {
    if (!g.providerFound.found) return "provider_not_found";
    return g.oauth.supported === "no" ? "no_oauth" : "guide";
  }
  if (g.oauth.supported === "no") return "no_oauth";
  const allUnknown = g.oauth.supported === "unknown" && FACT_KEYS.every((k) => g.facts[k].answer === "unknown");
  return allUnknown && g.steps.length === 0 ? "provider_not_found" : "guide";
}

/** Plain line shown when what the person typed differs from the provider the run resolved to. Null when they match. */
export function inputNote(input: string | null | undefined, providerName: string): string | null {
  const typed = (input ?? "").trim();
  if (!typed) return null;
  const norm = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
  if (norm(typed) === norm(providerName)) return null;
  return `You typed "${typed}". We took this to mean ${providerName}.`;
}

/**
 * The name as typed when it is written in another alphabet ("钉钉" for DingTalk), so a title can show it next to the
 * English name. Null for names in Latin letters and when it is the provider's name already.
 */
export function otherScriptName(input: string | null | undefined, providerName: string): string | null {
  const typed = (input ?? "").trim();
  if (!typed || typed.toLowerCase() === providerName.toLowerCase()) return null;
  return /[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}]/u.test(typed) ? typed : null;
}
