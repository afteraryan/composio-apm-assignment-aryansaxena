// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { findQuote, normalizeForMatch } from "./quote-check";
import { provenDate } from "./wait";
import { computeDifficulty, type FactInput } from "./difficulty";
import { FACT_KEYS, type FactKey } from "./schema";

// ---------------- quote check ----------------

const PAGE = `<title>OAuth</title>
  Apps   must be  verified before they can be used by
  more than 100 users.  Google’s “sensitive” scopes require   review – usually 3–5 days.
  Click "Create app" ( top right ) .`;

test("finds a quote despite whitespace, case and non-breaking spaces", () => {
  const m = findQuote(PAGE, "apps must be verified before they can be used by more than 100 users");
  assert.equal(m.found, true);
  assert.match(m.excerpt!, /Apps\s+must be/);
});

test("treats curly quotes and straight quotes as equal", () => {
  assert.equal(findQuote(PAGE, `Google's "sensitive" scopes require review`).found, true);
});

test("treats en dash and hyphen as equal", () => {
  assert.equal(findQuote(PAGE, "require review - usually 3-5 days").found, true);
});

test("ignores spaces inside brackets and before punctuation", () => {
  assert.equal(findQuote(PAGE, `Click "Create app" (top right).`).found, true);
});

test("supports ... to skip text, parts must be in order", () => {
  assert.equal(findQuote(PAGE, "Apps must be verified ... require review").found, true);
  assert.equal(findQuote(PAGE, "require review ... Apps must be verified").found, false);
});

test("rejects a paraphrase", () => {
  assert.equal(findQuote(PAGE, "Apps need verification before exceeding 100 users").found, false);
});

test("rejects quotes that are too short to mean anything", () => {
  assert.equal(findQuote(PAGE, "apps").found, false);
  assert.equal(findQuote(PAGE, "Apps must be verified ... by").found, false);
});

test("normalizeForMatch collapses and lowercases", () => {
  assert.equal(normalizeForMatch("  A\u200B  B\u2014C  "), "a b-c");
});

// ---------------- difficulty ----------------

function facts(overrides: Partial<Record<FactKey, FactInput>>): Record<FactKey, FactInput> {
  const base = Object.fromEntries(
    FACT_KEYS.map((k) => [k, { answer: "no", label: "quote_confirmed" } as FactInput]),
  ) as Record<FactKey, FactInput>;
  base.selfServeCreate = { answer: "yes", label: "quote_confirmed" };
  base.ownAccountWorksImmediately = { answer: "yes", label: "quote_confirmed" };
  base.optionalListingReview = { answer: "no", label: "quote_confirmed" };
  return { ...base, ...overrides };
}

/** Review is not known to gate outside users, so review facts can still matter. */
const GATE_UNKNOWN: Partial<Record<FactKey, FactInput>> = { reviewBeforeOutsideUsers: { answer: "unknown", label: "unverified" } };

test("all clear is Self-serve", () => {
  const d = computeDifficulty(facts({}));
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, null);
});

test("confirmed review raises to Review required", () => {
  const d = computeDifficulty(facts({ reviewBeforeOutsideUsers: { answer: "yes", label: "quote_confirmed" } }));
  assert.equal(d.rating, "Review required");
});

test("unconfirmed yes only gives 'could be up to'", () => {
  const d = computeDifficulty(facts({ ...GATE_UNKNOWN, paidAudit: { answer: "yes", label: "source_cited" } }));
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, "Gated");
});

test("cannot create self-serve, confirmed, is Gated", () => {
  const d = computeDifficulty(facts({ selfServeCreate: { answer: "no", label: "quote_confirmed" } }));
  assert.equal(d.rating, "Gated");
});

test("cap plus review gives the higher tier", () => {
  const d = computeDifficulty(
    facts({
      reviewBeforeOutsideUsers: { answer: "yes", label: "quote_confirmed" },
      userCapBeforeReview: { answer: "yes", label: "quote_confirmed" },
      demoVideoRequired: { answer: "yes", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Review required");
});

test("three unknown tier facts means not enough evidence", () => {
  const u: FactInput = { answer: "unknown", label: "unverified" };
  const d = computeDifficulty(facts({ reviewBeforeOutsideUsers: { answer: "yes", label: "source_cited" }, paidAudit: u, demoVideoRequired: u, securityAssessment: u }));
  assert.equal(d.rating, "Not enough evidence to rate");
  assert.equal(d.unknownCount, 3);
});

test("unknowns that cannot raise a confirmed Gated tier do not block the rating", () => {
  const u: FactInput = { answer: "unknown", label: "unverified" };
  const d = computeDifficulty(
    facts({ partnerOrSalesRequired: { answer: "yes", label: "quote_confirmed" }, paidAudit: u, demoVideoRequired: u, securityAssessment: u }),
  );
  assert.equal(d.rating, "Gated");
});

test("a paid plan alone does not change the tier", () => {
  const d = computeDifficulty(facts({ paidPlanRequired: { answer: "yes", label: "quote_confirmed" } }));
  assert.equal(d.rating, "Self-serve");
});

test("unknown informational facts do not count toward the unknown limit", () => {
  const u: FactInput = { answer: "unknown", label: "unverified" };
  const d = computeDifficulty(facts({ ...GATE_UNKNOWN, privacyPolicyRequired: u, customerAdminApproval: u, paidAudit: u }));
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, "Gated");
  assert.equal(d.needsCustomerAdmin, null);
});

// Slack-like: review exists, but only for an optional marketplace listing.
test("review facts for an optional listing do not raise the tier (Slack-like)", () => {
  const yes: FactInput = { answer: "yes", label: "quote_confirmed" };
  const d = computeDifficulty(
    facts({
      reviewBeforeOutsideUsers: { answer: "no", label: "quote_confirmed" },
      optionalListingReview: yes,
      securityAssessment: yes,
      demoVideoRequired: yes,
      businessVerification: { answer: "unknown", label: "unverified" },
      paidAudit: yes,
    }),
  );
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, null);
  assert.equal(d.unknownCount, 0);
  const sec = d.breakdown.find((b) => b.fact === "securityAssessment")!;
  assert.equal(sec.counted, false);
  assert.match(sec.explanation, /optional listing/);
});

test("the same review facts raise the tier when review gates outside users (Gmail-like)", () => {
  const yes: FactInput = { answer: "yes", label: "quote_confirmed" };
  const d = computeDifficulty(facts({ reviewBeforeOutsideUsers: yes, securityAssessment: yes, paidAudit: yes }));
  assert.equal(d.rating, "Gated");
});

test("review facts alone, with the gate unknown, only set could-be-up-to", () => {
  const yes: FactInput = { answer: "yes", label: "quote_confirmed" };
  const d = computeDifficulty(
    facts({ reviewBeforeOutsideUsers: { answer: "unknown", label: "unverified" }, securityAssessment: yes }),
  );
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, "Review required");
});

// Salesforce-like: a 30 minute activation delay is a wait, so the own-account answer is yes.
test("a short activation delay with no provider action does not raise the tier (Salesforce-like)", () => {
  const d = computeDifficulty(
    facts({
      ownAccountWorksImmediately: { answer: "yes", label: "quote_confirmed" },
      reviewBeforeOutsideUsers: { answer: "no", label: "quote_confirmed" },
      optionalListingReview: { answer: "yes", label: "quote_confirmed" },
      securityAssessment: { answer: "yes", label: "quote_confirmed" },
      customerAdminApproval: { answer: "yes", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.needsCustomerAdmin, true);
});

test("a provider that must act before your own account works is still Review required", () => {
  const d = computeDifficulty(facts({ ownAccountWorksImmediately: { answer: "no", label: "quote_confirmed" } }));
  assert.equal(d.rating, "Review required");
});

test("an unknown answer never shows quote-confirmed evidence", () => {
  const d = computeDifficulty(facts({ businessVerification: { answer: "unknown", label: "quote_confirmed" } }));
  assert.equal(d.breakdown.find((b) => b.fact === "businessVerification")!.label, "unverified");
});

// ---------------- headline wait ----------------

import { headlineWait } from "./wait";
import type { GuideTimeEstimate, TimeRange } from "./schema";

const R = (min: number | null, max: number | null, unit: TimeRange["unit"] = "weeks"): TimeRange => ({ min, max, unit });
const est = (stated: TimeRange, dev: TimeRange): GuideTimeEstimate =>
  ({
    handsOn: { range: R(1, 2, "hours"), basis: "" },
    waitParts: [],
    providerStatedWait: { range: stated, claim: {} as never },
    developerReportedWait: { range: dev, claim: {} as never },
  }) as GuideTimeEstimate;

test("headline wait uses the provider figure when there is one", () => {
  assert.deepEqual(headlineWait(est(R(4, 12), R(null, null)), "Review required"), { text: "4 to 12 weeks", source: "provider states" });
});

test("headline wait falls back to the developer-reported figure and says so", () => {
  const w = headlineWait(est(R(null, null), R(2, null)), "Gated");
  assert.equal(w.source, "developers report");
  assert.equal(w.text, "At least 2 weeks");
});

test("headline wait never shows no wait beside a review tier", () => {
  const w = headlineWait(est(R(0, 0, "minutes"), R(null, null)), "Review required");
  assert.equal(w.source, "unknown");
});

test("headline wait shows no wait for a self-serve tier", () => {
  assert.equal(headlineWait(est(R(0, 0, "minutes"), R(null, null)), "Self-serve").text, "No wait (0 minutes)");
});

// ---------------- source origin ----------------

import { providerDomains, sourceOrigin } from "../ui/format";

test("source host is compared with the provider's own domains", () => {
  const d = providerDomains({ website: "https://slack.com", developerDocsUrl: "https://docs.slack.dev/", developerConsoleUrl: "https://api.slack.com/apps" });
  assert.equal(sourceOrigin("https://docs.slack.dev/authentication", d)?.kind, "provider");
  assert.equal(sourceOrigin("https://api.slack.com/apps", d)?.kind, "provider");
  assert.equal(sourceOrigin("https://nango.dev/docs/slack", d)?.kind, "third_party");
  assert.equal(sourceOrigin(null, d), null);
});

test("an own-account wait of zero is fine under a review tier", () => {
  assert.equal(headlineWait(est(R(0, 0, "minutes"), R(null, null)), "Review required", "own").text, "No wait (0 minutes)");
});

test("a cap that lets some users in is Capped until review, not Review required (HubSpot-like)", () => {
  const d = computeDifficulty(
    facts({
      userCapBeforeReview: { answer: "yes", label: "quote_confirmed" },
      reviewBeforeOutsideUsers: { answer: "no", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Capped until review");
});

test("with a cap, a paid audit for the review that lifts it still makes the tier Gated", () => {
  const d = computeDifficulty(
    facts({
      userCapBeforeReview: { answer: "yes", label: "quote_confirmed" },
      reviewBeforeOutsideUsers: { answer: "no", label: "quote_confirmed" },
      paidAudit: { answer: "yes", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Gated");
});

test("Discord-like: verification needed only for Discovery or past a threshold does not raise the tier", () => {
  const d = computeDifficulty(
    facts({
      reviewBeforeOutsideUsers: { answer: "no", label: "unverified" },
      optionalListingReview: { answer: "yes", label: "quote_confirmed" },
      businessVerification: { answer: "yes", label: "quote_confirmed" },
      securityAssessment: { answer: "yes", label: "quote_confirmed" },
      paidAudit: { answer: "yes", label: "quote_confirmed" },
      demoVideoRequired: { answer: "yes", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Self-serve");
  assert.equal(d.couldBeUpTo, null);
});

test("Discord-like with a confirmed cap and no review facts is Capped until review", () => {
  const d = computeDifficulty(
    facts({
      reviewBeforeOutsideUsers: { answer: "no", label: "unverified" },
      userCapBeforeReview: { answer: "yes", label: "quote_confirmed" },
    }),
  );
  assert.equal(d.rating, "Capped until review");
});

import { cumulativeRange, displayAnswer } from "../ui/format";

test("outside-users hands-on time is cumulative and never below own-account time", () => {
  const r = cumulativeRange({ min: 1, max: 2, unit: "hours" }, { min: 30, max: 60, unit: "minutes" });
  assert.deepEqual(r, { min: 1.5, max: 3, unit: "hours" });
  const own = { min: 2, max: 3, unit: "hours" as const };
  const out = cumulativeRange(own, { min: 1, max: 2, unit: "days" as const });
  assert.equal(out.unit, "days");
  assert.ok(out.min! * 24 >= own.min);
});

test("an unconfirmed yes or no is shown as probable", () => {
  assert.equal(displayAnswer("no", "unverified"), "Probably no (not confirmed)");
  assert.equal(displayAnswer("yes", "quote_confirmed"), "yes");
  assert.equal(displayAnswer("unknown", "unverified"), "unknown");
});

// ---------------- wait parts ----------------

import { extraWaitLines, headlineFromParts, waitLabel } from "./wait";
import type { WaitPart } from "./schema";

const part = (over: Partial<WaitPart>): WaitPart =>
  ({ kind: "review", gates: "public_launch", range: R(1, 2), statedBy: "provider_docs", sourceDate: null, claim: {} as never, ...over }) as WaitPart;
const estP = (parts: WaitPart[]): GuideTimeEstimate => ({ handsOn: { range: R(1, 2, "hours"), basis: "" }, waitParts: parts }) as GuideTimeEstimate;

test("billing cycle only (Xero-like): no review wait, the billing cycle is its own line", () => {
  const t = estP([part({ kind: "billing_cycle", range: R(0, 31, "days") })]);
  const w = headlineWait(t, "Self-serve");
  assert.equal(w.text, "No review wait");
  assert.deepEqual(extraWaitLines(t), ["Billing cycle delay: 0 to 31 days (provider docs)"]);
  assert.equal(headlineWait(t, "Review required").text, "Unknown");
});

test("old staff post (Zoom-like) is shown with its year, not as docs", () => {
  const t = estP([part({ statedBy: "provider_staff_post", range: R(4, 12), sourceDate: "2022-03-01" })]);
  const w = headlineWait(t, "Review required");
  assert.equal(w.source, "provider staff post");
  assert.equal(waitLabel(w), "4 to 12 weeks (provider staff post, 2022)");
});

test("beta-only approval wait is never the public launch headline", () => {
  const t = estP([part({ kind: "beta_approval", gates: "beta", range: R(2, 3, "days") })]);
  assert.equal(headlineWait(t, "Capped until review").text, "Unknown");
  assert.equal(headlineWait(t, "Self-serve").text, "No review wait");
  assert.deepEqual(extraWaitLines(t), ["Beta approval wait: 2 to 3 days (provider docs)"]);
});

test("provider docs beat staff posts, which beat developer reports; reports show count and dates", () => {
  const docs = part({ range: R(5, 5, "days") });
  const staff = part({ statedBy: "provider_staff_post", range: R(4, 12), sourceDate: "2021" });
  const d1 = part({ statedBy: "developer_report", range: R(2, 2), sourceDate: "2024-01-05" });
  const d2 = part({ statedBy: "developer_report", range: R(3, 3), sourceDate: "2025-06-01" });
  assert.equal(headlineFromParts([d1, staff, docs], "public_launch", "Review required").source, "provider docs");
  assert.equal(headlineFromParts([d1, staff], "public_launch", "Review required").source, "provider staff post");
  const w = headlineFromParts([d1, d2], "public_launch", "Review required");
  assert.equal(waitLabel(w), "2 to 3 weeks (developers report, 2 reports, Jan 2024 to Jun 2025)");
});

test("Gmail-like: separate reviews are not merged; the longest shows with its name, the other is its own line", () => {
  const brand = part({ range: R(2, 3, "days"), claim: { text: "Brand verification typically takes 2 to 3 business days." } as never });
  const restricted = part({ range: R(6, 6), claim: { text: "Google estimates 6 weeks for restricted scope verification." } as never });
  const t = estP([brand, restricted]);
  const w = headlineWait(t, "Review required");
  assert.equal(waitLabel(w), "6 weeks (provider docs, Google estimates 6 weeks for restricted scope verification.)");
  assert.deepEqual(extraWaitLines(t, "outside", "Review required"), ["Other review: 2 to 3 days (provider docs): Brand verification typically takes 2 to 3 business days."]);
});

test("Zoom-like: developer reports are shown beside the provider figure, one report is one report", () => {
  const staff = part({ statedBy: "provider_staff_post", range: R(5, 5, "days"), sourceDate: "2026-10-07" });
  const d1 = part({ statedBy: "developer_report", range: R(21, 21, "days"), sourceDate: "2026-11-06" });
  const d2 = part({ statedBy: "developer_report", range: R(14, 14, "days"), sourceDate: "2026-11-19" });
  assert.equal(waitLabel(headlineWait(estP([staff, d1, d2]), "Review required")), "5 days (provider staff post, 2026); developers report 14 to 21 days (2 reports, Nov 2026)");
  assert.equal(waitLabel(headlineWait(estP([staff, d1]), "Review required")), "5 days (provider staff post, 2026); developers report 21 days (1 report, Nov 2026)");
});

// ---------------- time check ----------------
import { checkTiming, costCaseProblems, timeCaseProblems } from "./timing";
import { costCases, costHeadline } from "../../components/cost-headline";

const r = (min: number | null, max: number | null, unit: "minutes" | "hours" | "days" | "weeks") => ({ min, max, unit });
const quotedWait = (max: number, unit: "days" | "weeks", text: string) => ({ kind: "review", gates: "public_launch", range: r(1, max, unit), statedBy: "provider_docs", sourceDate: null, claim: { text } });
const timingGuide = (launchWait: ReturnType<typeof r> | null, waits: unknown[], providerStep: boolean) =>
  ({
    timing: { test: { work: r(30, 60, "minutes"), wait: null, text: "" }, launch: { work: r(1, 2, "days"), wait: launchWait, text: "" } },
    time: { outsideUsers: { waitParts: waits } },
    steps: providerStep ? [{ owner: "provider", stage: "launch" }] : [],
  }) as never;

test("time check: a launch wait shorter than a quoted wait is flagged", () => {
  const flags = checkTiming(timingGuide(r(2, 3, "days"), [quotedWait(3, "days", "brand check"), quotedWait(6, "weeks", "scope review")], true));
  assert.equal(flags.length, 1);
  assert.match(flags[0], /scope review/);
});

test("time check: no launch wait while a provider step waits is flagged", () => {
  assert.equal(checkTiming(timingGuide(null, [], true)).length, 1);
});

test("time check: the review of an optional listing is not a launch wait", () => {
  const guide = (launchWait: ReturnType<typeof r> | null, cap: "yes" | "no", condition: string | null) =>
    ({
      ...(timingGuide(launchWait, [], false) as object),
      timing: {
        test: { work: r(30, 60, "minutes"), wait: null, text: "" },
        launch: { work: r(1, 2, "days"), wait: launchWait, text: "", cases: [{ when: "if you do not list", time: "1 to 2 days" }, { when: "if you list", time: "Up to 12 weeks" }] },
      },
      steps: [{ owner: "provider", stage: "launch", condition }],
      facts: { optionalListingReview: { answer: "yes" }, reviewBeforeOutsideUsers: { answer: "no" }, userCapBeforeReview: { answer: cap } },
    }) as never;
  const listing = "Only if you list on the Marketplace";
  assert.match(checkTiming(guide(r(0, 12, "weeks"), "no", listing)).join(), /optional listing/);
  assert.deepEqual(checkTiming(guide(null, "no", listing)), []);
  // Installs are capped until the app is listed, so not everyone can connect without the listing.
  assert.deepEqual(checkTiming(guide(r(0, 12, "weeks"), "yes", listing)), []);
  // A review every developer must pass is a launch wait.
  assert.deepEqual(checkTiming(guide(r(0, 12, "weeks"), "no", null)), []);
});

test("time cases: a conditional launch step needs each case with its time", () => {
  const guide = (cases: { when: string; time: string }[], condition: string | null) => ({
    timing: { test: {}, launch: { cases } },
    steps: [{ title: "Wait for the review", stage: "launch", owner: "provider", condition }],
  });
  const a = { when: "if you share the app without a listing", time: "45 to 90 min" };
  const b = { when: "if you also list it", time: "Up to 12 weeks" };
  assert.match(timeCaseProblems(guide([], "Only if you list")).join(), /has no cases/);
  assert.match(timeCaseProblems(guide([a], "Only if you list")).join(), /only one case/);
  assert.deepEqual(timeCaseProblems(guide([a, b], "Only if you list")), []);
  assert.deepEqual(timeCaseProblems(guide([], null)), []);
  // A step with no published time makes its case open-ended.
  const open = (cases: { when: string; time: string }[]) => {
    const g = guide(cases, "Only with restricted scopes");
    return timeCaseProblems({ ...g, steps: [...g.steps, { title: "Pass the security assessment", stage: "launch", owner: "you", condition: "Only if you store mail", timeText: "No published time" }] });
  };
  assert.match(open([a, b]).join(), /Pass the security assessment/);
  assert.deepEqual(open([a, b, { when: "if you also store mail (adds a security assessment)", time: "6 weeks or more" }]), []);
});

test("cost cases: a cost only some developers pay needs who pays what", () => {
  const item = { label: "Security assessment", moment: "launch" as const, min: 675, max: null, currency: "USD", period: "year" as const, tiers: null, tierUnit: null, sourceUrl: null, condition: "Only if you store mail" };
  const pays = { moment: "launch" as const, when: "if your servers store email", price: "From $675 a year" };
  const free = { moment: "launch" as const, when: "if your app only sends email", price: "Free" };
  const cost = (launch: string, cases: (typeof pays)[]) => ({ test: "Free", launch, items: [item], cases });
  assert.match(costCaseProblems(cost("From $675 a year", [])).join(), /no launch cases/);
  assert.match(costCaseProblems(cost("From $675 a year", [pays])).join(), /only one launch case/);
  assert.match(costCaseProblems(cost("Free, or $675+ a year", [pays, free])).join(), /must be the same text/);
  assert.deepEqual(costCaseProblems(cost("From $675 a year", [pays, free])), []);
  assert.deepEqual(costCaseProblems({ ...cost("Free", []), items: [] }), []);
  assert.deepEqual(costCases(cost("From $675 a year", [pays, free])), [
    { title: "Cost to launch depends on your case", lines: [{ value: "From $675 a year", text: "if your servers store email" }, { value: "Free", text: "if your app only sends email" }] },
  ]);
  // A guide without cases still shows the price and who pays it.
  assert.deepEqual(costCases(cost("Paid", [])), [{ title: "Paid only in some cases", lines: [{ value: "$675 a year", text: "Security assessment. Only if you store mail." }] }]);
});

test("the cost headline is the writer's own words: code never turns Free into Unknown or Paid", () => {
  const item = (moment: "test" | "launch", min: number | null, max: number | null) => ({ label: "x", moment, min, max, currency: "USD", period: "once" as const, tiers: null, tierUnit: null, sourceUrl: null, condition: null });
  assert.deepEqual(costHeadline({ test: "Free", launch: "Free", items: [], cases: [] }), { free: true });
  assert.deepEqual(costHeadline({ test: "Free", launch: "Free", items: [item("test", null, null)], cases: [] }), { free: false, test: "Free", launch: "Free" });
});

test("time check: consistent times give no flags", () => {
  assert.deepEqual(checkTiming(timingGuide(r(2, 6, "weeks"), [quotedWait(6, "weeks", "scope review")], true)), []);
});

test("a quote may join pieces of the page with ..., in order and close together", () => {
  const page = [
    "Restricted scopes are explained further down this page.",
    "x ".repeat(2000),
    "Restricted scopes",
    "| Scope code | Description",
    "| https://mail.google.com/ | Read, compose, send, and permanently delete all your email from Gmail.",
    "Note: Request this scope only if your application needs to immediately and permanently delete threads and messages, bypassing the trash.",
    "| https://www.googleapis.com/auth/gmail.readonly | View your email messages and settings.",
  ].join("\n");
  const q = "Restricted scopes | Scope code ... | https://www.googleapis.com/auth/gmail.readonly | View your email messages and settings.";
  assert.equal(findQuote(page, q).found, true, "the heading and the row prove the scope is restricted; the earlier mention of the words is skipped");
  assert.equal(findQuote(page, "View your email messages and settings. ... Restricted scopes | Scope code").found, false, "pieces must be in page order");
  const far = `Restricted scopes | Scope code\n${"y ".repeat(2000)}\n| gmail.readonly | View your email messages and settings.`;
  assert.equal(findQuote(far, "Restricted scopes | Scope code ... gmail.readonly | View your email messages").found, false, "pieces far apart do not join");
});

test("a wait part keeps only the part of its date that its quote shows", () => {
  assert.equal(provenDate("2026-10-26", ["[Post 1] Jaime (not staff), 2026-10-26: ... We submitted on August 28"]), "2026-10-26");
  assert.equal(provenDate("2026-10-05", ["Revised October 5, 2026 ... approx. 3 weeks"]), "2026-10-05");
  assert.equal(provenDate("2026-10-05", ["5 Oct 2026 ... approx. 3 weeks"]), "2026-10-05");
  assert.equal(provenDate("2026-10-05", ["In 2026 it took approx. 3 weeks"]), "2026", "only the year is shown");
  assert.equal(provenDate("2026-02-24", ["Jan 27 : Initial OAuth verification submitted"]), null, "no year in the quote");
  assert.equal(provenDate("2021", ["a 2021 post"]), "2021");
  assert.equal(provenDate(null, ["2026"]), null);
});

test("a cost item priced 0 does not turn the guide's Free into Paid", () => {
  const item = (moment: "test" | "launch", min: number | null, max: number | null) => ({ label: "x", moment, min, max, currency: "USD", period: "once" as const, tiers: null, tierUnit: null, sourceUrl: null, condition: null });
  const cost = (test: string, items: ReturnType<typeof item>[]) => ({ test, launch: "From $675 a year", items, cases: [] });
  assert.deepEqual(costHeadline(cost("Free", [item("test", 0, 0), item("launch", 675, 4500)])), { free: false, test: "Free", launch: "From $675 a year" });
});
