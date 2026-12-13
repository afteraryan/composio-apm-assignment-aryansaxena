import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guideToMarkdown } from "./markdown";
import { citedParts, claimsOf, cleanMarks, countMarks, fixParts, numberGuide, referenceProblems, sectionClaimsToTextClaims, unmarkedParts, dropRemoved, replaceLines } from "./references";
import { GuideSchema, type AgentGuide, type Claim, type ClaimInput, type Guide } from "./schema";
import { uniqueClaims } from "../ui/claims";
import { parseInline } from "./inline";

const slack = () => GuideSchema.parse(JSON.parse(readFileSync("lib/guide/fixtures/slack.json", "utf8"))) as Guide;
const claim = (text: string): Claim => ({ id: text, text, sourceUrl: null, quote: null, endpointUrl: null, check: null, evidence: { label: "unverified", reason: "no_source", checkedAt: "", excerpt: null, endpoint: null, note: null } });

/** A saved guide with its marks set by hand: text claims A and B, one step with claim S, one blocker with B again. */
function marked(): Guide {
  const g = slack();
  return {
    ...g,
    textClaims: [claim("A"), claim("B")],
    overview: { howItWorks: "One.[[2]]", surprises: "Two.[[1]]", decideFirst: "Three.[[2]]" },
    overallDifficulty: null,
    timeNotes: null,
    costNotes: null,
    otherWays: null,
    beforeYouStart: [],
    steps: [{ ...g.steps[0], clicks: [{ text: "Open https://a.example/x[[1]]", paste: null }], why: null, commonMistake: null, claims: [claim("S"), claim("left over")] }],
    blockers: [{ whatYouSee: "Stop.[[1]]", why: "w", fix: "f", workaround: null, claims: [claim("B")] }],
  };
}

test("numbers run through the guide in reading order, and one claim keeps one number", () => {
  const { guide, references, stepSources, blockerSources, composio } = numberGuide(marked());
  assert.equal(guide.overview!.howItWorks, "One.[[1]]");
  assert.equal(guide.overview!.surprises, "Two.[[2]]");
  assert.equal(guide.overview!.decideFirst, "Three.[[1]]");
  assert.equal(composio, 3);
  assert.equal(guide.steps[0].clicks[0].text, "Open https://a.example/x[[4]]");
  assert.equal(guide.blockers[0].whatYouSee, "Stop.[[1]]");
  assert.deepEqual(stepSources, [[5]]);
  assert.deepEqual(blockerSources, [[]]);
  assert.deepEqual(references.map((r) => r.n), references.map((_, i) => i + 1));
  assert.equal(references[4].claim.text, "left over");
});

test("an alternate method's marks count in its own claims, and are numbered, checked and dropped as a step's are", () => {
  const method = { id: "api-key", name: "API key", description: "- Keys are free.[[1]]\n- No review.[[2]]", where: "https://a.example/keys", extras: [], claims: [claim("M1"), claim("M2"), claim("M left")] };
  const g: Guide = { ...marked(), alternateMethods: [method] };
  const { guide, references, methodSources, stepSources, composio } = numberGuide(g);
  assert.equal(composio, 3, "Composio's claim comes before the methods, as it came before Other ways");
  assert.equal(guide.alternateMethods![0].description, "- Keys are free.[[4]]\n- No review.[[5]]");
  assert.equal(guide.steps[0].clicks[0].text, "Open https://a.example/x[[6]]");
  assert.deepEqual(stepSources, [[7]]);
  assert.deepEqual(methodSources, [[8]], "a claim its description does not point to is listed under it");
  assert.equal(references.find((r) => r.n === 4)!.where, "Alternate method: API key");
  assert.equal(claimsOf(references).length, uniqueClaims(g).length);

  assert.deepEqual(referenceProblems(g), []);
  assert.match(referenceProblems({ ...g, alternateMethods: [{ ...method, description: "No marks." }] }).join("\n"), /Alternate method "API key" has claims but no mark/);
  assert.match(referenceProblems({ ...g, alternateMethods: [{ ...method, claims: [] }] }).join("\n"), /Alternate method "API key" has no claims/);
  assert.equal(cleanMarks({ ...g, alternateMethods: [{ ...method, description: "Free.[[1, 9]]" }] }).alternateMethods![0].description, "Free.[[1]]");

  const loose: Guide = { ...g, alternateMethods: [{ ...method, description: "- Keys are free.[[1]]\n- Unproven line." }] };
  const parts = unmarkedParts(loose).filter((p) => p.where === "Alternate method: API key");
  assert.deepEqual(parts.map((p) => p.part), ["Unproven line."], "every fact in a method needs a mark, as in Time and Cost");
  const fixed = fixParts(loose, new Map([[parts[0].id, { claims: [], unproven: "Unproven line." }]]));
  assert.equal(fixed.guide.alternateMethods![0].description, "- Keys are free.[[1]]\n- Unproven line.[[4]]", "the new claim joins the method's own list");
  assert.equal(fixed.guide.alternateMethods![0].claims[3].text, "Unproven line.");
  assert.equal(loose.alternateMethods![0].claims.length, 3, "the guide passed in is unchanged");

  const gone = claim("M1");
  gone.removed = { reason: "The page says the opposite.", sourceUrl: null, quote: null };
  const dropped = dropRemoved({ ...g, alternateMethods: [{ ...method, claims: [gone, claim("M2"), claim("M left")] }] });
  assert.equal(dropped.guide.alternateMethods![0].description, "- Keys are free.\n- No review.[[1]]", "the method keeps its text, without the removed claim's mark");
  assert.deepEqual(dropped.guide.alternateMethods![0].claims.map((c) => c.text), ["M2", "M left"]);
  assert.deepEqual(dropped.removed.map((r) => [r.claim.text, r.where]), [["M1", "Alternate method: API key"]]);
});

test("every claim of a saved guide is in the list exactly once", () => {
  for (const slug of ["slack", "gmail", "github", "xero"]) {
    const g = GuideSchema.parse(JSON.parse(readFileSync(`data/guides/${slug}.json`, "utf8"))) as Guide;
    assert.equal(claimsOf(numberGuide(g).references).length, uniqueClaims(g).length, slug);
  }
});

test("marks are cleaned: joined marks split, marks to no claim and marks in titles removed", () => {
  const g = marked();
  g.overview!.howItWorks = "One. [[1, 2]][[9]]";
  g.steps[0].title = "Title[[1]]";
  const c = cleanMarks(g);
  assert.equal(c.overview!.howItWorks, "One.[[1]][[2]]");
  assert.equal(c.steps[0].title, "Title");
});

test("a step without claims and an empty blocker list are reported", () => {
  assert.deepEqual(referenceProblems(marked()), []);
  const g = marked();
  g.steps[0].claims = [];
  const p = referenceProblems(g).join("\n");
  assert.match(p, /has no claims/);
  assert.match(referenceProblems({ ...marked(), blockers: [] }).join("\n"), /blockers is empty/);
});

test("a mark right after a web address is not part of the address, and the export has no marks", () => {
  assert.deepEqual(parseInline("https://a.example/x[[4]]."), [
    { kind: "link", text: "a.example/x", url: "https://a.example/x" },
    { kind: "ref", text: "", n: 4 },
    { kind: "text", text: "." },
  ]);
  assert.doesNotMatch(guideToMarkdown(marked()), /\[\[\d/);
});

test("each number is checked with the words before it, and an unproven part gets its own unverified number", () => {
  const g = marked();
  g.overview!.howItWorks = "Send is sensitive,[[1]] and read is restricted.[[2]] More.";
  const parts = citedParts(g);
  assert.deepEqual(parts.slice(0, 2).map((p) => [p.part, p.claims.map((c) => c.text)]), [["Send is sensitive,", ["A"]], ["and read is restricted.", ["B"]]]);
  const { guide, added } = fixParts(g, new Map([[parts[1].id, { claims: [], unproven: "Read is restricted." }]]));
  assert.equal(guide.overview!.howItWorks, "Send is sensitive,[[1]] and read is restricted.[[2]][[3]] More.");
  assert.equal(guide.textClaims[2].text, "Read is restricted.");
  assert.equal(added.length, 1);
  const other = fixParts(g, new Map([[parts[0].id, { claims: [claim("A"), claim("C")], unproven: "" }]]));
  assert.equal(other.guide.overview!.howItWorks, "Send is sensitive,[[1]][[3]] and read is restricted.[[2]] More.", "a claim it already has is not added again");
  assert.equal(other.added.length, 0);
  assert.equal(g.textClaims.length, 2, "the guide passed in is unchanged");
});

const input = (text: string): ClaimInput => ({ text, sourceUrl: null, quote: null, endpointUrl: null });

/** The agent's answer, with every text section's marks counting in its own claims. */
function answer(): AgentGuide {
  const g = slack();
  return {
    ...g,
    overview: { howItWorks: "One.[[1]]", surprises: "Two.[[2]]", decideFirst: "Three.[[1, 2]]", claims: [input("O1"), input("O2")] },
    overallDifficulty: { level: "hard", reason: "Review.[[1]] Bad.[[3]]", claims: [input("D1")] },
    timeNotes: { text: "- Weeks.[[2]]\n- Days.[[1]]", claims: [input("T1"), input("T2")] },
    costNotes: { text: "Free.", claims: [] },
    alternateMethods: [{ name: "Personal token", description: "- Tokens are free.[[1]]\n- No review.[[2]] Gone.[[3]]", where: "https://a.example/tokens", extras: [{ label: "Needs", type: "list", value: "an account" }], claims: [input("M1"), input("M2")] }],
    beforeYouStart: { items: ["A policy.[[1]]", "A domain.[[1]]"], claims: [input("B1")] },
    steps: [{ ...g.steps[0], clicks: [{ text: "Click.[[1]]", paste: null }], claims: [input("S1")] }],
    blockers: [{ whatYouSee: "Stop.[[1]]", why: "w", fix: "f", workaround: null, claims: [input("K1")] }],
  } as unknown as AgentGuide;
}

test("each section's claims move into textClaims and every mark still points to its own claim", () => {
  const g = sectionClaimsToTextClaims(answer());
  assert.deepEqual(g.textClaims.map((c) => c.text), ["O1", "O2", "D1", "T1", "T2", "B1"], "all claims, in reading order");
  const at = (t: string) => [...t.matchAll(/\[\[(\d+)\]\]/g)].map((m) => g.textClaims[Number(m[1]) - 1]?.text ?? m[1]);
  assert.deepEqual(at(g.overview!.howItWorks), ["O1"]);
  assert.deepEqual(at(g.overview!.surprises), ["O2"]);
  assert.deepEqual(at(g.overview!.decideFirst), ["O1", "O2"], "a mark with two numbers becomes two marks");
  assert.deepEqual(at(g.overallDifficulty!.reason), ["D1", "0"], "a mark past its section's claims never points into another section");
  assert.deepEqual(at(g.timeNotes!), ["T2", "T1"]);
  assert.equal(g.costNotes, "Free.", "an empty claim list stays empty and moves nothing");
  assert.equal(g.otherWays, null, "new answers never write the older section");
  assert.deepEqual(g.alternateMethods, [
    { id: "personal-token", name: "Personal token", description: "- Tokens are free.[[1]]\n- No review.[[2]] Gone.[[3]]", where: "https://a.example/tokens", extras: [{ label: "Needs", type: "list", value: "an account" }], claims: [input("M1"), input("M2")], readyToTest: null, cost: null },
  ], "a method keeps its own claims and numbering; code adds its id; a time or cost the writer did not give is null");
  assert.equal(cleanMarks(g).alternateMethods![0].description, "- Tokens are free.[[1]]\n- No review.[[2]] Gone.", "a mark past the method's own claims is removed");
  assert.deepEqual(g.beforeYouStart.map(at), [["B1"], ["B1"]]);
  assert.equal(g.steps[0].clicks[0].text, "Click.[[1]]", "steps keep their own numbering");
  assert.equal(g.blockers[0].whatYouSee, "Stop.[[1]]");
  assert.ok(!("claims" in g.overview!), "the stored overview has no claims of its own");
});

test("after the conversion only the marks that pointed to no claim are removed", () => {
  const g = sectionClaimsToTextClaims(answer());
  const clean = cleanMarks(g);
  assert.equal(countMarks(g) - countMarks(clean), 2, "one in the difficulty reason, one in the method");
  assert.equal(clean.overallDifficulty!.reason, "Review.[[3]] Bad.");
  assert.deepEqual(referenceProblems(clean).filter((p) => p.includes("points to no claim")), []);
});

test("a section with no text and no claims stays empty", () => {
  const a = answer();
  const g = sectionClaimsToTextClaims({ ...a, overview: null, overallDifficulty: null, timeNotes: { text: "  ", claims: [] }, beforeYouStart: { items: [], claims: [] } } as AgentGuide);
  assert.equal(g.overview, null);
  assert.equal(g.timeNotes, null);
  assert.deepEqual(g.beforeYouStart, []);
  assert.deepEqual(g.textClaims, []);
});

test("text with no mark after it in the text sections goes to the text check; steps and headings do not", () => {
  const g = marked();
  g.overview!.howItWorks = "Send is sensitive.[[1]] Read is restricted.";
  g.timeNotes = "### What Google says\n- No time is published.\n- Review takes 6 weeks.[[2]]";
  assert.deepEqual(unmarkedParts(g).map((p) => p.part), ["Read is restricted.", "No time is published."], "headings, step clicks and blockers are left out");
  const parts = unmarkedParts(g);
  const { guide, added } = fixParts(g, new Map([[parts[0].id, { claims: [claim("B")], unproven: "" }], [parts[1].id, { claims: [], unproven: "No time is published." }]]));
  assert.equal(guide.overview!.howItWorks, "Send is sensitive.[[1]] Read is restricted.[[3]]", "a claim elsewhere that states it gets a number (numberGuide merges it with B)");
  assert.equal(guide.timeNotes, "### What Google says\n- No time is published.[[4]]\n- Review takes 6 weeks.[[2]]");
  assert.equal(added.length, 1);
  assert.deepEqual(citedParts(g).map((p) => p.part), ["Send is sensitive.", "Two.", "Three.", "Review takes 6 weeks.", "Open https://a.example/x", "Stop."]);
});

test("the run log no longer judges lines without marks, and a waiting step needs no mark", () => {
  const g = marked();
  g.timeNotes = "- Google publishes no time for the assessor's own work, so none is given here.";
  g.steps = [{ ...g.steps[0], owner: "provider", clicks: [{ text: "Wait for the review.", paste: null }], why: null, commonMistake: null, claims: [claim("S")] }];
  assert.deepEqual(referenceProblems(g), []);
});

test("a removed claim leaves the guide with its marks, the marks after it are renumbered, and it goes to the list once", () => {
  const g = marked();
  const A = g.textClaims[0];
  g.textClaims[0] = { ...A, removed: { reason: "The page says the opposite.", sourceUrl: "https://a.example", quote: "No." } };
  const gone = g.textClaims[0];
  g.steps[0].claims[1].splitOff = [{ ...claim("detail"), splitNote: "n", removed: { reason: "r", sourceUrl: null, quote: null } }, { ...claim("kept detail"), splitNote: "n" }];
  const { guide, removed } = dropRemoved(g, new Map([[gone, { line: "Two.", where: "Overview" }]]));
  assert.deepEqual(guide.textClaims.map((c) => c.text), ["B"]);
  assert.equal(guide.overview!.howItWorks, "One.[[1]]", "B was 2 and is now 1");
  assert.equal(guide.overview!.surprises, "Two.", "the mark to the removed claim is gone");
  assert.deepEqual(guide.steps[0].claims[1].splitOff!.map((c) => c.text), ["kept detail"]);
  assert.deepEqual(removed.map((r) => [r.claim.text, r.where, r.line]), [["A", "Overview", "Two."], ["detail", "Detail of: left over", null]]);
});

test("a line is replaced by its text with marks, keeping its indent", () => {
  const g = marked();
  g.timeNotes = "- Weeks.[[1]]\n  - Days.[[2]]";
  const out = replaceLines(g, new Map([["- Days.[[2]]", "- Some days.[[2]]"]]));
  assert.equal(out.timeNotes, "- Weeks.[[1]]\n  - Some days.[[2]]");
});
