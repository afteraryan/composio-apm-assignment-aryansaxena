// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedEdits, editDistance, isSureTypo, isSwap, squash, typoMatches } from "./typo";
import { freeMisspelling, precheck, slugify } from "../agent/triage";

test("edit distance counts a swap of neighbouring letters as one edit", () => {
  assert.equal(editDistance("notoin", "notion"), 1);
  assert.equal(editDistance("gronola", "granola"), 1);
  assert.equal(editDistance("slak", "slack"), 1);
  assert.equal(editDistance("abc", "xyz"), 3);
  assert.equal(editDistance("abcdef", "uvwxyz", 1), 2);
});

test("short names allow no typo, longer names allow more", () => {
  assert.equal(allowedEdits(3), 0);
  assert.equal(allowedEdits(4), 1);
  assert.equal(allowedEdits(8), 1);
  assert.equal(allowedEdits(9), 2);
});

const LIB = [
  { name: "Granola", slug: "granola" },
  { name: "Notion", slug: "notion" },
  { name: "Google Sheets", slug: "google-sheets" },
];

test("typo matches find the close name and ignore spacing and case", () => {
  assert.equal(typoMatches("gronola", LIB)[0].entry.slug, "granola");
  assert.equal(typoMatches("Gogle sheets", LIB)[0].entry.slug, "google-sheets");
  assert.deepEqual(typoMatches("granola", LIB), [], "an exact name is not a typo");
  assert.deepEqual(typoMatches("asana", LIB), []);
  assert.deepEqual(typoMatches("abc", LIB), []);
});

test("names in other alphabets pass the free checks; pure symbols do not", () => {
  assert.equal(precheck("钉钉"), null);
  assert.equal(precheck("ВКонтакте"), null);
  assert.notEqual(precheck("!!!"), null);
  assert.notEqual(precheck("???"), null);
  assert.equal(squash("ВКонтакте"), "вконтакте");
  assert.equal(slugify("DingTalk"), "dingtalk");
});

test("the free check stops only sure typos; short names one letter apart go to triage", () => {
  assert.ok(isSwap("notoin", "notion"));
  assert.ok(!isSwap("motion", "notion"));
  assert.ok(isSureTypo("gronola", "granola"));
  assert.ok(!isSureTypo("motion", "notion"));
  const lib = [...LIB, { name: "Zoom", slug: "zoom" }, { name: "Xero", slug: "xero" }, { name: "HubSpot", slug: "hubspot" }];
  for (const real of ["Motion", "Loom", "Zero", "Xeno", "Zoho"]) assert.equal(freeMisspelling(real, lib), null, real);
  for (const [typo, meant] of [["gronola", "Granola"], ["notoin", "Notion"], ["hubpsot", "HubSpot"]]) {
    const q = freeMisspelling(typo, lib);
    assert.equal(q?.type === "did_you_mean" && q.name, meant, typo);
  }
});

test("the free check also catches a sure misspelling of an app on Composio's list that has no guide yet", () => {
  const q = freeMisspelling("mailchimpp", LIB);
  assert.equal(q?.type === "did_you_mean" && `${q.name}|${q.inLibrary}`, "Mailchimp|false");
});

test("names on Composio's list that end in MCP match without the suffix", () => {
  const known = [{ name: "Granola MCP", slug: "granola_mcp" }];
  assert.equal(typoMatches("gronola", known)[0]?.entry.name, "Granola MCP");
  const q = freeMisspelling("gronola", []);
  assert.equal(q?.type === "did_you_mean" && `${q.name}|${q.inLibrary}`, "Granola MCP|false");
  assert.equal(freeMisspelling("granola", []), null, "the right spelling is not a typo");
});

test("only a typed or pasted address is opened before triage, never a guess", async () => {
  const { probeUrls } = await import("../agent/site-probe");
  assert.deepEqual(probeUrls("aftertales.afteraryan.com"), ["https://aftertales.afteraryan.com"]);
  assert.deepEqual(probeUrls("https://www.zoho.com/crm"), ["https://www.zoho.com/crm"]);
  assert.deepEqual(probeUrls("afteraryan"), [], "a bare name is not guessed as name.com");
  assert.deepEqual(probeUrls("what is the weather"), []);
});
