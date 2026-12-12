/**
 * Typed slots: the claims that fill a fixed question (the difficulty facts and the two provider waits).
 * Each slot knows its subject, so the checker can judge whether a quote is about it, and how to set itself to unknown.
 */
import { FACT_KEYS, FACT_QUESTIONS, type Claim, type Guide } from "./schema";

export type Slot = { subject: string; setUnknown: () => void };

/** Slots of a guide, keyed by the claim object that fills them. */
export function slotsOf(g: Pick<Guide, "facts" | "time">): Map<Claim, Slot> {
  const m = new Map<Claim, Slot>();
  for (const k of FACT_KEYS) {
    const f = g.facts[k];
    if (f) m.set(f.claim, { subject: FACT_QUESTIONS[k], setUnknown: () => void (f.answer = "unknown") });
  }
  for (const [who, t] of [["your own account", g.time.ownAccount], ["outside users", g.time.outsideUsers]] as const) {
    const clear = (w: { range: { min: number | null; max: number | null } }) => () => {
      w.range.min = null;
      w.range.max = null;
    };
    if (t.providerStatedWait)
      m.set(t.providerStatedWait.claim, {
        subject: `How long the provider says approval takes before the app works for ${who}. The provider itself must state the wait.`,
        setUnknown: clear(t.providerStatedWait),
      });
    if (t.developerReportedWait)
      m.set(t.developerReportedWait.claim, {
        subject: `How long developers report that approval takes before the app works for ${who}. It must be a report by developers (forum, issue, post), not the provider's own statement.`,
        setUnknown: clear(t.developerReportedWait),
      });
    for (const p of t.waitParts ?? []) {
      const by = p.statedBy === "provider_docs" ? "the provider's own documentation" : p.statedBy === "provider_staff_post" ? "an employee of the provider" : "a developer who is not provider staff, describing their own experience";
      m.set(p.claim, {
        subject: `A wait before the app works for ${who} (${p.kind.replace("_", " ")}), stated by ${by}. The quote must contain the wait figure.`,
        setUnknown: () => void (p.range = null),
      });
    }
  }
  return m;
}
