/**
 * Facts answered yes or no are backed by a claim. After the checks and corrections, the claim may have been
 * narrowed or split so that it no longer supports the answer. Pure logic for the step that catches this:
 * which facts to ask about, and how a "does not support" verdict is applied.
 */
import { FACT_KEYS, FACT_QUESTIONS, type FactKey, type Guide } from "./schema";

export type AnswerItem = { fact: FactKey; question: string; answer: "yes" | "no"; claim: string; quote: string | null };
/**
 * supported: the guide's claims state the answer. weak: the answer is plausible but rests only on unverified or
 * absence-based evidence (kept, shown as probably yes or no, cannot raise the confirmed tier).
 * not_addressed: nothing in the guide addresses the question, or it is contradicted (answer becomes unknown).
 */
export type AnswerSupport = "supported" | "weak" | "not_addressed";
export type AnswerVerdict = { fact: FactKey; support: AnswerSupport; reason: string };

/** Facts with a yes or no answer and a quote behind them. Answers with no quote already show as probable. */
export function factsToCheck(g: Pick<Guide, "facts">): AnswerItem[] {
  const out: AnswerItem[] = [];
  for (const k of FACT_KEYS) {
    const f = g.facts[k];
    if (!f || (f.answer !== "yes" && f.answer !== "no") || !f.claim.quote) continue;
    out.push({ fact: k, question: FACT_QUESTIONS[k], answer: f.answer, claim: f.claim.text, quote: f.claim.quote ?? null });
  }
  return out;
}

type Holder = Pick<Guide, "facts"> & { answerDowngrades?: Record<string, string>; answerWeak?: Record<string, string> };
const clean = (r: string, fallback: string) => r.replace(/\s*—\s*/g, ", ").trim() || fallback;

/**
 * Apply the verdicts. not_addressed sets the answer to unknown and keeps the reason; weak keeps the answer and
 * records why it is only probable; supported clears both. Only yes or no answers are touched. Returns the facts set to unknown.
 */
export function applyAnswerVerdicts(g: Holder, verdicts: AnswerVerdict[]): FactKey[] {
  const changed: FactKey[] = [];
  for (const v of verdicts) {
    const f = g.facts[v.fact];
    if (!f || (f.answer !== "yes" && f.answer !== "no")) continue;
    const drop = (m: Record<string, string> | undefined) => {
      if (!m) return m;
      const { [v.fact]: _gone, ...rest } = m;
      return Object.keys(rest).length ? rest : undefined;
    };
    g.answerWeak = drop(g.answerWeak);
    if (v.support === "weak") g.answerWeak = { ...(g.answerWeak ?? {}), [v.fact]: clean(v.reason, "Rests on unverified evidence.") };
    else if (v.support === "not_addressed") {
      f.answer = "unknown";
      g.answerDowngrades = { ...(g.answerDowngrades ?? {}), [v.fact]: clean(v.reason, "No claim supports this answer.") };
      changed.push(v.fact);
    }
  }
  return changed;
}

/** What the difficulty rule sees for each fact: a weak answer counts as unverified, so it can only raise "could be up to". */
export function factInputsOf(g: Holder) {
  return Object.fromEntries(
    FACT_KEYS.map((k) => [k, { answer: g.facts[k].answer, label: g.answerWeak?.[k] ? ("unverified" as const) : g.facts[k].claim.evidence.label }]),
  ) as Record<FactKey, { answer: Guide["facts"][FactKey]["answer"]; label: Guide["facts"][FactKey]["claim"]["evidence"]["label"] }>;
}
