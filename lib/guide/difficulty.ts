/**
 * Difficulty is computed from facts, never chosen by the model.
 *
 * Rule:
 *  - Each fact may push the tier up when it holds (for most facts "yes", for some "no").
 *  - Only facts whose claim is quote_confirmed raise the confirmed tier.
 *  - Facts that hold but are not quote-confirmed, and unknown facts, set "could be up to <tier>".
 *  - If three or more unknown facts could each raise the tier above the confirmed tier, the rating is
 *    "Not enough evidence to rate". Unknowns that cannot change the result do not count.
 *  - Review-related facts (security assessment, paid audit, business verification, demo video) only count
 *    when the review gates outside users connecting at all. If "reviewBeforeOutsideUsers" is no, the review
 *    is only for an optional listing (or a later stage) and these facts never raise the tier. If it is
 *    unknown or not confirmed by a quote, they can only set "could be up to". A confirmed cap on outside users
 *    counts as review gating growth (the review lifts the cap), so they stay in play. A requirement that applies
 *    only past a threshold (for example a bot in more than 100 servers) or only to an optional feature (a listing)
 *    must be answered "no" on its own fact, not recorded as a general verification or audit requirement.
 *  - A short activation delay is a wait, not a review. "ownAccountWorksImmediately" is no only when the
 *    provider has to act.
 */
import {
  FACT_QUESTIONS,
  FACT_KEYS,
  NOT_ENOUGH_EVIDENCE,
  TIERS,
  type Answer,
  type Difficulty,
  type EvidenceLabel,
  type FactKey,
  type Tier,
} from "./schema";

type Rule = { raisesTo: Tier | null; when: Answer; why: string; /** True if the fact only matters when review gates outside users. */ reviewFact?: boolean };

/** Plain line shown in the guide when an optional listing has its own review. It never raises the tier. */
export const OPTIONAL_LISTING_LINE = "Listing in the provider's directory is optional and has its own approval step.";

/** Which tier each fact pushes toward, and on which answer. null means informational only. */
export const FACT_RULES: Record<FactKey, Rule> = {
  selfServeCreate: { raisesTo: "Gated", when: "no", why: "You cannot create the app without contacting the provider." },
  ownAccountWorksImmediately: {
    raisesTo: "Review required",
    when: "no",
    why: "Even your own account cannot connect until the provider acts.",
  },
  userCapBeforeReview: { raisesTo: "Capped until review", when: "yes", why: "Outside users are capped until review." },
  reviewBeforeOutsideUsers: {
    raisesTo: "Review required",
    when: "yes",
    why: "No outside user can connect before the provider reviews the app.",
  },
  optionalListingReview: {
    raisesTo: null,
    when: "yes",
    why: "Only an optional marketplace or directory listing is reviewed.",
  },
  securityAssessment: { raisesTo: "Review required", when: "yes", why: "Review includes a security assessment.", reviewFact: true },
  paidAudit: { raisesTo: "Gated", when: "yes", why: "Review needs a paid third-party security audit.", reviewFact: true },
  businessVerification: { raisesTo: "Review required", when: "yes", why: "You must verify your business first.", reviewFact: true },
  privacyPolicyRequired: { raisesTo: null, when: "yes", why: "A privacy policy URL is needed, which rarely blocks anyone." },
  demoVideoRequired: { raisesTo: "Review required", when: "yes", why: "Review needs a demo video.", reviewFact: true },
  customerAdminApproval: {
    raisesTo: null,
    when: "yes",
    why: "Each customer's admin must approve, which slows every new customer but is not a provider gate.",
  },
  partnerOrSalesRequired: {
    raisesTo: "Gated",
    when: "yes",
    why: "A partner agreement, a partner programme application or a sales contact is required.",
  },
  paidPlanRequired: {
    raisesTo: null,
    when: "yes",
    why: "You must pay the provider to serve real customers. This is a cost, not a gate.",
  },
};

export type FactInput = { answer: Answer; label: EvidenceLabel };

const rank = (t: Tier) => TIERS.indexOf(t);
const maxTier = (a: Tier, b: Tier): Tier => (rank(a) >= rank(b) ? a : b);

export function computeDifficulty(facts: Record<FactKey, FactInput>): Difficulty {
  let confirmed: Tier = "Self-serve";
  let possible: Tier = "Self-serve";
  const unknownRaises: Tier[] = [];
  const breakdown: Difficulty["breakdown"] = [];

  // Does review gate outside users? closed: no. open: yes, confirmed by a quote. possible: anything else.
  const gateFact = facts.reviewBeforeOutsideUsers;
  // If outside users are capped until review (confirmed), the review is what lifts the cap, so its requirements count.
  const cap = facts.userCapBeforeReview;
  const cappedConfirmed = cap.answer === "yes" && cap.label === "quote_confirmed";
  const gate: "closed" | "open" | "possible" =
    (gateFact.answer === "yes" && gateFact.label === "quote_confirmed") || (gateFact.answer === "no" && cappedConfirmed)
      ? "open"
      : gateFact.answer === "no" && cap.answer !== "yes"
        ? "closed"
        : "possible";

  for (const key of FACT_KEYS) {
    const rule = FACT_RULES[key];
    const answer = facts[key].answer;
    // An unknown answer has no evidence behind it, whatever the claim next to it quotes.
    const label: EvidenceLabel = answer === "unknown" ? "unverified" : facts[key].label;
    const holds = answer === rule.when;
    let counted = false;
    let explanation: string;

    if (rule.reviewFact && gate === "closed") {
      explanation = holds
        ? "This applies only to an optional listing, not to outside users connecting. Does not change the tier."
        : "Review does not gate outside users, so this does not change the tier.";
    } else if (rule.raisesTo === null) {
      explanation = holds ? `${rule.why} Does not change the tier.` : "Does not change the tier.";
    } else if (answer === "unknown") {
      unknownRaises.push(rule.raisesTo);
      possible = maxTier(possible, rule.raisesTo);
      explanation = `Unknown. If it holds, the tier could be ${rule.raisesTo}.`;
    } else if (holds && label === "quote_confirmed" && !(rule.reviewFact && gate !== "open")) {
      counted = true;
      confirmed = maxTier(confirmed, rule.raisesTo);
      possible = maxTier(possible, rule.raisesTo);
      explanation = `${rule.why} Confirmed by a quote, so it raises the tier to ${rule.raisesTo}.`;
    } else if (holds) {
      possible = maxTier(possible, rule.raisesTo);
      explanation = `${rule.why} ${
        rule.reviewFact && gate !== "open" ? "It is not confirmed that review gates outside users" : "Not confirmed by a quote"
      }, so it only means the tier could be ${rule.raisesTo}.`;
    } else {
      explanation = "Does not raise the tier.";
    }

    breakdown.push({
      fact: key,
      question: FACT_QUESTIONS[key],
      answer,
      label,
      raisesTo: rule.raisesTo,
      counted,
      explanation,
    });
  }

  const couldBeUpTo = rank(possible) > rank(confirmed) ? possible : null;
  const admin = facts.customerAdminApproval.answer;
  const needsCustomerAdmin = admin === "unknown" ? null : admin === "yes";
  // Only unknowns that could lift the tier above what is already confirmed make the rating uncertain.
  const unknownCount = unknownRaises.filter((t) => rank(t) > rank(confirmed)).length;
  const notEnough = unknownCount >= 3;

  const rating = notEnough ? NOT_ENOUGH_EVIDENCE : confirmed;
  let headline: string;
  if (notEnough) {
    headline = `${unknownCount} key facts are unknown, so this guide does not rate the difficulty.`;
  } else {
    headline = `${HEADLINES[confirmed]}${couldBeUpTo ? ` Could be up to ${couldBeUpTo}: some facts are not confirmed.` : ""}`;
  }
  if (needsCustomerAdmin) headline += " Each customer's admin must also approve the app.";
  if (facts.paidPlanRequired.answer === "yes") headline += " Serving real customers costs money.";

  return { rating, confirmedTier: confirmed, couldBeUpTo, headline, unknownCount, needsCustomerAdmin, breakdown };
}

const HEADLINES: Record<Tier, string> = {
  "Self-serve": "Self-serve: you can create the app and outside users can connect without a provider review.",
  "Capped until review": "Capped until review: outside users can connect, but only up to a limit until the provider reviews the app.",
  "Review required": "Review required: no outside user can connect until the provider reviews the app.",
  Gated: "Gated: you need a partner agreement, a paid audit or a sales contact before real customers can connect.",
};
