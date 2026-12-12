// Run with: npm test. The optional "similar" field of a not-found answer, and what the not-found card takes from a record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GuideSchema, ProviderFoundSchema, type Guide } from "./schema";
import { AGENT_SCHEMA } from "../agent/research";
import { noResultOf, runSentence, shownName } from "./no-result";

/** A not-found record, only the fields the card reads. */
const record = (extra: Partial<Guide> = {}) =>
  ({
    providerFound: { found: false, reason: "No such app." },
    couldNotVerify: [
      { question: "Does an app called Brillo Books exist?", whoToAsk: "The person who asked for it.", whereToLook: "Their invoices or login address." },
      { question: "Does Composio have a managed app for it?", whoToAsk: "Composio support", whereToLook: "Composio's docs" },
      { question: "Does it offer OAuth?", whoToAsk: "The vendor", whereToLook: "Its developer docs" },
    ],
    steps: [{ title: "Confirm the exact app and vendor", owner: "you" }],
    ...extra,
  }) as unknown as Guide;

test("providerFound.similar is optional, holds at most 3 apps, and records without it still parse", () => {
  assert.equal(ProviderFoundSchema.safeParse({ found: false, reason: "none" }).success, true);
  const one = { name: "Xero", website: "https://developer.xero.com", why: "Near-identical name" };
  assert.equal(ProviderFoundSchema.safeParse({ found: false, reason: "none", similar: [one] }).success, true);
  assert.equal(ProviderFoundSchema.safeParse({ found: false, reason: "none", similar: [{ ...one, website: null }] }).success, true);
  assert.equal(ProviderFoundSchema.safeParse({ found: false, reason: "none", similar: [one, one, one, one] }).success, false);
  assert.equal(ProviderFoundSchema.safeParse({ found: false, reason: "none", similar: [{ name: "Xero" }] }).success, false);
  // A record saved before the field existed is still a valid guide.
  const asana = JSON.parse(readFileSync("lib/guide/fixtures/asana.json", "utf8"));
  assert.equal(asana.providerFound?.similar, undefined);
  assert.equal(GuideSchema.safeParse(asana).success, true);
  // The writer's answer format offers the field without requiring it.
  const pf = (AGENT_SCHEMA.schema as { properties: Record<string, { properties: Record<string, unknown>; required: string[] }> }).properties.providerFound;
  assert.ok(pf.properties.similar, "similar is in the answer format");
  assert.deepEqual([...pf.required].sort(), ["found", "reason"]);
});

test("the card's near matches come only from the structured field, and what to check is at most 3 items", () => {
  const none = noResultOf(record());
  assert.deepEqual(none.similar, []);
  assert.equal(none.next.length, 3);
  assert.equal(none.next[0].title, "Confirm the exact app and vendor");
  assert.ok(!none.next.some((n) => /composio/i.test(n.title)), "the Composio question is answered elsewhere");
  assert.deepEqual(none.next[1], { title: "Does an app called Brillo Books exist?", ask: "The person who asked for it", look: "Their invoices or login address" });

  const withSimilar = noResultOf(record({ providerFound: { found: false, reason: "none", similar: [{ name: "Xero", website: null, why: "Similar name" }] } }));
  assert.deepEqual(withSimilar.similar.map((s) => s.name), ["Xero"]);
});

test("sentences and names on the card", () => {
  assert.equal(runSentence({ agents: 6, searches: 18, pages: 6, took: 82.9 }), "6 agents ran 18 searches and read 6 pages in 1:22.");
  assert.equal(runSentence({ agents: 1, searches: 1, pages: 0, took: 5 }), "1 agent ran 1 search in 0:05.");
  assert.equal(runSentence({ agents: 0, searches: 0, pages: 0, took: 5 }), "The research looked for it for 0:05.");
  assert.equal(shownName("Xerolux Accounting", "Xerolux Accounting"), "Xerolux Accounting");
  assert.equal(shownName("https://www.brillobooks.io", "Brillo Books"), "Brillo Books");
  assert.equal(shownName("", "Brillo Books"), "Brillo Books");
});
