/**
 * Recompute everything that is derived from a guide's facts and claims: the difficulty,
 * the evidence counts, the second-check summary and the flagged claim ids.
 * Used after saved guides are edited or re-checked, so the stored numbers never disagree with the claims.
 */
import { computeDifficulty } from "./difficulty";
import { factInputsOf } from "./answers";
import { FACT_KEYS, type Claim, type FactKey, type Guide } from "./schema";
import { collectClaims } from "../ui/claims";

export function allClaims(g: Guide): Claim[] {
  return collectClaims(g).map((l) => l.claim);
}

export function recomputeDerived(g: Guide): Guide {
  g.difficulty = computeDifficulty(factInputsOf(g));

  const claims = allClaims(g);
  const byLabel = { tested_by_person: 0, quote_confirmed: 0, endpoint_checked: 0, source_cited: 0, unverified: 0 };
  for (const c of claims) byLabel[c.evidence.label]++;
  const checked = claims.filter((c) => c.check);
  const n = (v: string) => checked.filter((c) => c.check!.verdict === v).length;
  g.verification = {
    totalClaims: claims.length,
    byLabel,
    pageNotCheckable: claims.filter((c) => c.evidence.reason === "page_not_checkable").length,
    checker: {
      model: checked.length ? checked[0].check!.model : g.verification.checker.model,
      sampled: checked.length,
      supported: n("supported"),
      partlySupported: n("partly_supported"),
      notSupported: n("not_supported"),
      contradicted: n("contradicted"),
      error: g.verification.checker.error,
    },
  };
  g.flaggedClaimIds = claims.filter((c) => c.check?.verdict === "not_supported" && c.originalText === undefined).map((c) => c.id);
  return g;
}
