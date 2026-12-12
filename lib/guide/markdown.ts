/**
 * Guide to plain markdown, for coding agents and for copying.
 * Steps are tagged by owner, and every claim carries its evidence label inline.
 */
import { OPTIONAL_LISTING_LINE } from "./difficulty";
import { CUMULATIVE_NOTE, cumulativeRange, displayAnswer } from "../ui/format";
import { extraWaitLines, headlineWait, waitLabel } from "./wait";
import { DISPLAY_TEXT, countDisplay, displayText, type DisplayLabel } from "./display-label";
import { uniqueClaims } from "../ui/claims";
import { withoutMarks } from "./references";
import { sessionSamples } from "./session-code";
import type { Claim, FactKey, Guide, GuideTimeEstimate, StepOwner, TimeRange } from "./schema";

export const OWNER_TAGS: Record<StepOwner, string> = {
  agent: "[AGENT]",
  agent_drafts: "[AGENT DRAFTS]",
  you: "[YOU]",
  provider: "[PROVIDER WAIT]",
  customer_admin: "[CUSTOMER ADMIN]",
};

function evidence(c: Claim): string {
  const parts = [displayText(c)];
  if (c.evidence.reason === "page_not_checkable") parts.push("page had no readable text");
  if (c.evidence.reason === "quote_not_found") parts.push("quote not found on the page");
  if (c.evidence.endpoint) parts.push(`HTTP ${c.evidence.endpoint.status ?? "failed"} on ${c.evidence.endpoint.checkedAt.slice(0, 10)}`);
  if (c.check) parts.push(`second check: ${c.check.verdict.replace("_", " ")}`);
  const src = c.sourceUrl ? ` ${c.sourceUrl}` : "";
  return `[${parts.join("; ")}${src ? ";" + src : ""}]`;
}

function claimLine(c: Claim): string {
  let s = `${c.text} ${evidence(c)}`;
  if (c.quote && c.evidence.label !== "unverified") s += `\n  > "${c.quote}"`;
  if (c.originalText !== undefined) s += `\n  Corrected after checking. First wording: ${c.originalText}`;
  if (c.check?.verdict === "not_supported" && c.originalText === undefined) s += `\n  WARNING: a second check found this not supported by the quote: ${c.check.reason}`;
  for (const d of c.splitOff ?? []) s += `
  Unverified detail, no quote found: ${d.text}`;
  return s;
}

function range(r: TimeRange): string {
  if (r.min === null && r.max === null) return "unknown";
  if (r.min !== null && r.max !== null) return r.min === r.max ? `${r.min} ${r.unit}` : `${r.min} to ${r.max} ${r.unit}`;
  return r.min !== null ? `at least ${r.min} ${r.unit}` : `up to ${r.max} ${r.unit}`;
}

function time(t: GuideTimeEstimate, tier: Guide["difficulty"]["rating"], own?: GuideTimeEstimate): string[] {
  const hands = own ? `${range(cumulativeRange(own.handsOn.range, t.handsOn.range))}, ${CUMULATIVE_NOTE}` : range(t.handsOn.range);
  const out = [`- Hands-on work: ${hands} (${t.handsOn.basis})`];
  if (t.waitParts && t.waitParts.length > 0) {
    out.push(`- Review wait: ${waitLabel(headlineWait(t, tier, own ? "outside" : "own"))}`);
    for (const l of extraWaitLines(t, own ? "outside" : "own", tier)) out.push(`- ${l}`);
    for (const p of t.waitParts) {
      out.push(`- Wait part (${p.kind.replace("_", " ")}, holds up ${p.gates.replace("_", " ")}, ${p.statedBy.replace(/_/g, " ")}${p.sourceDate ? `, ${p.sourceDate}` : ""}): ${p.range ? range(p.range) : "no figure"}. ${claimLine(p.claim)}`);
    }
  }
  if (t.providerStatedWait) out.push(`- Provider wait, as the provider states it (older field): ${range(t.providerStatedWait.range)}. ${claimLine(t.providerStatedWait.claim)}`);
  if (t.developerReportedWait) out.push(`- Provider wait, as developers report it (older field): ${range(t.developerReportedWait.range)}. ${claimLine(t.developerReportedWait.claim)}`);
  return out;
}

export function guideToMarkdown(marked: Guide): string {
  // Every claim is written out in full under its step or blocker, so the numbers in the text are left out.
  const g = withoutMarks(marked);
  const L: string[] = [];
  L.push(`# How to set up an OAuth app for ${g.provider.name}`, "");
  L.push(`Generated ${g.generatedAt.slice(0, 10)}. Status: ${g.status}.${g.incompleteReason ? ` ${g.incompleteReason}` : ""}`, "");
  L.push(g.summary, "");
  if (g.provider.developerConsoleUrl) L.push(`Developer console: ${g.provider.developerConsoleUrl}`);
  if (g.provider.developerDocsUrl) L.push(`Developer docs: ${g.provider.developerDocsUrl}`);
  L.push("");

  L.push("## Do you need your own OAuth app?", "", g.composio.answer, `- ${claimLine(g.composio.claim)}`);
  for (const r of g.composio.reasonsForOwnApp) L.push(`- Reason to use your own app in production: ${r}`);
  L.push("");

  L.push(`## Difficulty: ${g.difficulty.rating}`, "", g.difficulty.headline, "");
  const listing = g.facts.optionalListingReview;
  if (listing?.answer === "yes") L.push(OPTIONAL_LISTING_LINE, ...(listing.claim?.text ? [`Source claim: ${listing.claim.text}`] : []), "");

  L.push("## Time until your own account connects", ...time(g.time.ownAccount, g.difficulty.rating), "");
  L.push("## Time until outside users can connect", ...time(g.time.outsideUsers, g.difficulty.rating, g.time.ownAccount), "");

  if (g.stages.length) {
    L.push("## Stages", "");
    for (const s of g.stages) {
      L.push(`### ${s.stage}: ${s.whoCanConnect}`);
      for (const r of s.entryRequirements) L.push(`- Required: ${r}`);
      for (const c of s.claims) L.push(`- ${claimLine(c)}`);
      L.push("");
    }
  }

  if (g.steps.length) {
    L.push("## Steps", "");
    g.steps.forEach((s, i) => {
      L.push(`${i + 1}. ${OWNER_TAGS[s.owner]} (${s.stage}) ${s.title}`);
      if (s.details) L.push(`   ${s.details}`);
      if (s.sessionCode && s.why) L.push(`   ${s.why}`);
      (s.clicks ?? []).forEach((c, k) => {
        L.push(`   ${k + 1}. ${c.text}`);
        if (c.paste) L.push("      ```", ...c.paste.split("\n").map((l) => `      ${l}`), "      ```");
      });
      if (s.sessionCode) {
        for (const x of sessionSamples(s.sessionCode.toolkit)) L.push(`   ${x.label}:`, "   ```", ...x.code.split("\n").map((l) => `   ${l}`), "   ```");
      }
      if (s.why && !s.sessionCode) L.push(`   Why: ${s.why}`);
      if (s.finishedWhen) L.push(`   Finished when: ${s.finishedWhen}`);
      if (s.url) L.push(`   URL: ${s.url}`);
      if (s.agentNote) L.push(`   What an agent can do: ${s.agentNote}`);
      if (s.commonMistake) L.push(`   Common mistake: ${s.commonMistake}`);
      if (s.draft) L.push(`   Draft, ${s.draft.label}:`, "   ```", ...s.draft.text.split("\n").map((l) => `   ${l}`), "   ```");
      for (const c of s.claims) L.push(`   - ${claimLine(c).replace(/\n/g, "\n   ")}`);
    });
    L.push("");
  }

  if (g.blockers.length) {
    L.push("## Blockers", "");
    for (const b of g.blockers) {
      L.push(`### ${b.whatYouSee}`, `- Why: ${b.why}`, `- Fix: ${b.fix}`);
      if (b.workaround) L.push(`- Workaround: ${b.workaround}`);
      for (const c of b.claims) L.push(`- ${claimLine(c)}`);
      L.push("");
    }
  }

  if (g.scopes.length) {
    L.push("## Scopes", "", "| Scope | Purpose | Sensitivity | Effect on review | Evidence |", "| --- | --- | --- | --- | --- |");
    for (const s of g.scopes) {
      L.push(`| \`${s.name}\` | ${s.purpose} | ${s.sensitivity} | ${s.effectOnReview ?? ""} | ${displayText(s.claim)} |`);
    }
    L.push("");
  }

  L.push("## Why this rating", "", "| Question | Answer | Evidence | Effect |", "| --- | --- | --- | --- |");
  for (const b of g.difficulty.breakdown) {
    L.push(`| ${b.question} | ${displayAnswer(b.answer, b.label)} | ${b.answer === "unknown" ? DISPLAY_TEXT.unverified : displayText(g.facts[b.fact as FactKey]?.claim ?? { evidence: { label: b.label, endpoint: null } as Claim["evidence"], check: null })} | ${b.explanation}${g.answerDowngrades?.[b.fact] ? ` Answer set to unknown: ${g.answerDowngrades[b.fact]}` : ""} |`);
  }
  L.push("");

  L.push("## OAuth support", "", `Supported: ${g.oauth.supported}. ${g.oauth.notes}`, `- ${claimLine(g.oauth.claim)}`, ...g.oauth.endpointClaims.map((c) => `- ${claimLine(c)}`), "");

  if (g.contacts) {
    L.push(`## Who to contact at ${g.provider.name} when you are stuck`, "");
    if (g.contacts.length === 0) L.push(`No developer contact for ${g.provider.name} was found.`);
    for (const c of g.contacts) L.push(`- ${c.kind}: [${c.name}](${c.url}). ${c.useFor} ${claimLine(c.claim)}`);
    L.push("");
  }

  L.push("## What this guide could not verify", "");
  for (const q of g.couldNotVerify) L.push(`- ${q.question} Ask: ${q.whoToAsk}. Look: ${q.whereToLook}.`);
  L.push("");

  const v = g.verification;
  const dc = countDisplay(uniqueClaims(g).map((l) => l.claim));
  const total = Object.values(dc).reduce((a, b) => a + b, 0);
  L.push(
    "## Evidence summary",
    "",
    `${total} claims. ${(Object.keys(dc) as DisplayLabel[]).filter((k) => dc[k] > 0).map((k) => `${dc[k]} ${DISPLAY_TEXT[k]}`).join(", ")}.`,
    `Second check on ${v.checker.sampled} claims: ${v.checker.supported} supported, ${v.checker.partlySupported} partly supported, ${v.checker.notSupported} not supported.`,
    ...(g.answerDowngrades && Object.keys(g.answerDowngrades).length
      ? [`Answers set to unknown because the final claim did not support them: ${Object.keys(g.answerDowngrades).length}.`]
      : []),
    "",
  );
  return L.join("\n");
}
