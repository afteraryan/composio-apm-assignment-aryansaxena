// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractTokens, findCandidates, missingTokens, slotDecision, splitIsLossless, textHasToken } from "./support";

test("extracts numbers, scope names and proper nouns, skipping the provider name and sentence starts", () => {
  const t = extractTokens("Xero allows 5 connections, or 50 for Partners, and needs the accounting.transactions scope.", ["xero"]);
  assert.deepEqual(t.sort(), ["5", "50", "accounting.transactions", "partners"].sort());
});

test("numbers match as whole numbers only", () => {
  assert.equal(textHasToken("You can have 50 connections", "5"), false);
  assert.equal(textHasToken("You can have 5 connections", "5"), true);
  assert.equal(textHasToken("up to 1,000 users", "1000"), true);
});

test("missing tokens are those the quote lacks", () => {
  assert.deepEqual(missingTokens("Limit is 5 connections, 50 with a partner plan", "Limit is 5 connections"), ["50"]);
  assert.deepEqual(missingTokens("Takes 3 weeks", null), ["3"]);
});

test("finds the passage with the missing tokens and ignores passages without them", () => {
  const page = "Intro text here. Other stuff about billing. Uncertified apps are limited to 25 connections. More text. Certified apps have 50 connections after review.";
  const c = findCandidates(page, ["25"]);
  assert.equal(c.length, 1);
  assert.match(c[0].passage, /limited to 25 connections/);
  assert.deepEqual(findCandidates(page, ["999"]), []);
  assert.deepEqual(findCandidates(page, []), []);
});

test("with two tokens, both must be in the passage", () => {
  const page = "Apps get 5 connections. Separately, 50 is the cap for partners.";
  assert.equal(findCandidates(page, ["5", "50"]).length, 1);
  assert.equal(findCandidates("Only 5 here. Nothing else.", ["5", "50"]).length, 0);
});

test("a split is lossless only when every token survives", () => {
  assert.equal(splitIsLossless("Limit is 5 connections, 50 for partners", "Limit is 5 connections", ["50 for partners"]), true);
  assert.equal(splitIsLossless("Limit is 5 connections, 50 for partners", "Limit is 5 connections", []), false);
});

test("slot rule: about the subject keeps working, otherwise unverified or unknown", () => {
  assert.equal(slotDecision({ aboutSubject: true, originalMakesStatement: true }), "keep");
  assert.equal(slotDecision({ aboutSubject: false, originalMakesStatement: true }), "mark_unverified");
  assert.equal(slotDecision({ aboutSubject: false, originalMakesStatement: false }), "set_unknown");
});
