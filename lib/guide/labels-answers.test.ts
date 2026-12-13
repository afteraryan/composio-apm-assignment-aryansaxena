import { test } from "node:test";
import assert from "node:assert/strict";
import { countDisplay, displayLabel, displayText } from "./display-label";
import { applyAnswerVerdicts, factInputsOf, factsToCheck } from "./answers";
import { deriveOutcome } from "./outcome";
import { FACT_KEYS, type Guide } from "./schema";

const ev = (label: string, extra: object = {}) => ({ label, reason: "quote_found", checkedAt: "", excerpt: null, endpoint: null, note: null, ...extra }) as never;
const chk = (verdict: string) => ({ verdict, reason: "r", model: "haiku", checkedAt: "" }) as never;

test("quote found with a supported verdict shows quote supports the claim", () => {
  assert.equal(displayLabel({ evidence: ev("quote_confirmed"), check: chk("supported") }), "quote_supports");
  assert.equal(displayText({ evidence: ev("quote_confirmed"), check: chk("supported") }), "quote supports the claim");
});

test("quote found with partly or not supported verdict and no repair shows claim goes further", () => {
  for (const v of ["partly_supported", "not_supported"]) {
    assert.equal(displayLabel({ evidence: ev("quote_confirmed"), check: chk(v) }), "quote_goes_further");
  }
  assert.equal(displayText({ evidence: ev("quote_confirmed"), check: chk("partly_supported") }), "quote found, claim goes further");
});

test("a repaired claim does not show goes further", () => {
  assert.equal(displayLabel({ evidence: ev("quote_confirmed"), check: chk("partly_supported"), correctionKind: "split" }), "quote_supports");
});

test("quote found with no verdict shows not yet checked", () => {
  assert.equal(displayLabel({ evidence: ev("quote_confirmed"), check: null }), "quote_not_checked");
  assert.equal(displayText({ evidence: ev("quote_confirmed"), check: null }), "quote found, not yet checked");
});

test("other labels pass through and counts add up", () => {
  assert.equal(displayLabel({ evidence: ev("source_cited"), check: null }), "source_cited");
  assert.equal(displayLabel({ evidence: ev("unverified"), check: chk("supported") }), "unverified");
  const c = countDisplay([
    { evidence: ev("quote_confirmed"), check: chk("supported") },
    { evidence: ev("quote_confirmed"), check: null },
    { evidence: ev("unverified"), check: null },
  ]);
  assert.equal(c.quote_supports, 1);
  assert.equal(c.quote_not_checked, 1);
  assert.equal(c.unverified, 1);
});

function facts(over: Record<string, { answer: string; quote: string | null }> = {}) {
  return Object.fromEntries(
    FACT_KEYS.map((k) => [k, { answer: over[k]?.answer ?? "unknown", claim: { id: k, text: `claim ${k}`, quote: over[k]?.quote ?? null } }]),
  ) as unknown as Guide["facts"];
}

test("only yes or no answers with a quote are asked about", () => {
  const f = facts({ paidAudit: { answer: "yes", quote: "q" }, demoVideoRequired: { answer: "no", quote: null }, privacyPolicyRequired: { answer: "unknown", quote: "q" } });
  assert.deepEqual(factsToCheck({ facts: f }).map((i) => i.fact), ["paidAudit"]);
});

test("a not supported verdict sets the answer to unknown and keeps the reason", () => {
  const g = { facts: facts({ paidAudit: { answer: "yes", quote: "q" }, securityAssessment: { answer: "no", quote: "q" } }) } as { facts: Guide["facts"]; answerDowngrades?: Record<string, string> };
  const changed = applyAnswerVerdicts(g, [
    { fact: "paidAudit", support: "not_addressed", reason: "The claim is about a listing, not outside users." },
    { fact: "securityAssessment", support: "supported", reason: "ok" },
  ]);
  assert.deepEqual(changed, ["paidAudit"]);
  assert.equal(g.facts.paidAudit.answer, "unknown");
  assert.equal(g.facts.securityAssessment.answer, "no");
  assert.match(g.answerDowngrades!.paidAudit, /listing/);
});

test("a weak verdict keeps the answer, records why, and the difficulty sees it as unverified", () => {
  const g = { facts: facts({ paidAudit: { answer: "yes", quote: "q" } }) } as { facts: Guide["facts"]; answerWeak?: Record<string, string> };
  for (const k of FACT_KEYS) (g.facts[k].claim as { evidence?: unknown }).evidence = ev("quote_confirmed");
  assert.deepEqual(applyAnswerVerdicts(g, [{ fact: "paidAudit", support: "weak", reason: "Only implied." }]), []);
  assert.equal(g.facts.paidAudit.answer, "yes");
  assert.equal(factInputsOf(g).paidAudit.label, "unverified");
  applyAnswerVerdicts(g, [{ fact: "paidAudit", support: "supported", reason: "ok" }]);
  assert.equal(g.answerWeak, undefined);
  assert.equal(factInputsOf(g).paidAudit.label, "quote_confirmed");
});

test("an unknown answer is never downgraded again", () => {
  const g = { facts: facts() } as { facts: Guide["facts"]; answerDowngrades?: Record<string, string> };
  assert.deepEqual(applyAnswerVerdicts(g, [{ fact: "paidAudit", support: "not_addressed", reason: "x" }]), []);
  assert.equal(g.answerDowngrades, undefined);
});

test("the explicit providerFound signal decides the outcome, the heuristic is the fallback", () => {
  const base = { status: "complete", oauth: { supported: "yes" }, facts: facts(), steps: [{}] } as never;
  assert.equal(deriveOutcome({ ...(base as object), providerFound: { found: false, reason: "none" } } as never), "provider_not_found");
  const allUnknown = { status: "complete", oauth: { supported: "unknown" }, facts: facts(), steps: [] } as never;
  assert.equal(deriveOutcome({ ...(allUnknown as object), providerFound: { found: true, reason: "docs" } } as never), "guide");
  assert.equal(deriveOutcome(allUnknown), "provider_not_found");
});

test("an unknown OAuth answer, or a guide with no steps that is not a no, is OAuth unknown (Goibibo, 13 December 2026)", async () => {
  const { finishedStatus } = await import("./outcome");
  assert.equal(finishedStatus("yes", 5), "complete");
  assert.equal(finishedStatus("no", 0), "no_oauth");
  assert.equal(finishedStatus("unknown", 0), "oauth_unknown");
  assert.equal(finishedStatus("unknown", 3), "oauth_unknown");
  assert.equal(finishedStatus("yes", 0), "oauth_unknown");
});
