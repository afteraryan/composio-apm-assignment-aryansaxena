// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractTokens, findCandidates, missingTokens, slotDecision, splitIsLossless, textHasToken, unquotedTokens as unquoted } from "./support";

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

test("a word token is found with a plural ending, and a number keeps the unit written onto it", () => {
  assert.equal(textHasToken("Our Travel APIs is completely free to use", "api"), true);
  assert.equal(textHasToken("Read the FAQs first", "faq"), true);
  assert.equal(textHasToken("A rapid response", "api"), false, "only a plural ending, not any longer word");
  assert.deepEqual(unquoted("Sites need more than 100k monthly traffic.", "a large audience (more than 100k monthly traffic)"), []);
  assert.deepEqual(unquoted("Sites need 100 monthly visits.", "a large audience (more than 100k monthly traffic)"), ["100"], "100 is not 100k");
  assert.deepEqual(extractTokens("It weighs 100kg and costs 5m dollars", [], false), ["100", "5m"]);
});

test("13 December 2026 fixes, from refused findings an independent judge found true", async () => {
  const { isInitialsOf } = await import("./support");
  const { findQuote } = await import("./quote-check");
  const { routeWhereProblem } = await import("./routes");
  // A number inside a word is not a number.
  assert.deepEqual(unquoted("PKCE with S256 is required for every OAuth app.", "Every OAuth app must use Proof Key for Code Exchange (PKCE) with the S256 method."), []);
  // The subject named just before the quote, or in the page title, counts; a number never does.
  const before = "The MCP server is available on a case-by-case basis.";
  assert.deepEqual(unquoted("partners@skyscanner.net is the email for MCP server access.", "please contact your Account Manager or email partners@skyscanner.net", before), []);
  assert.deepEqual(unquoted("Applicants hear back within 14 days.", "Our team will get back to you soon.", "within 14 days"), ["14"]);
  // Initials of words the quote spells out.
  assert.equal(isInitialsOf("Clients use Dynamic Client Registration to register", "DCR"), true);
  assert.equal(isInitialsOf("Enterprise-Managed Authorization lets admins skip it", "EMA"), true);
  assert.equal(isInitialsOf("Dynamic registration of clients", "DCR"), false);
  // List markers on the page do not break a quote, nor does a full stop before " ... ".
  assert.equal(findQuote("Plans:\n- Business\n- Enterprise\nKeys do not expire.", "Business Enterprise Keys do not expire.").found, true);
  assert.equal(findQuote("List invitees, and their status. Other scopes. webhooks:write (optional) Recommended for updates.", "List invitees, and their status. ... webhooks:write (optional) Recommended").found, true);
  // A menu path written with ">" matches one written with an arrow.
  assert.equal(routeWhereProblem({ where: "Settings > Developer > Tokens" }, "https://x.example/docs", "Tokens can be made.", "Open Settings → Developer → Tokens to make one."), null);
});
