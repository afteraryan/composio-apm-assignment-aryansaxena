import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_SCHEMA } from "../agent/research";
import { SEARCH_GROUPS } from "../agent/searcher";
import { QUESTION_KEYS } from "../agent/findings";
import { providerHelpContacts } from "./composio-contacts";
import { guideToMarkdown } from "./markdown";
import { readFixtureGuide as readGuide } from "./fixtures/load";
import { collectClaims } from "../ui/claims";

test("the writer must answer contacts, and each contact carries a claim", () => {
  const props = (AGENT_SCHEMA.schema as { properties: Record<string, { items?: { required?: string[] } }>; required: string[] }).properties;
  assert.ok((AGENT_SCHEMA.schema as { required: string[] }).required.includes("contacts"));
  assert.deepEqual([...(props.contacts.items?.required ?? [])].sort(), ["claim", "kind", "name", "url", "useFor"]);
});

test("one searcher looks for contacts, and every question still has exactly one searcher", () => {
  assert.ok(QUESTION_KEYS.includes("contacts"));
  const all = SEARCH_GROUPS.flatMap((g) => g.keys);
  assert.deepEqual([...all].sort(), [...QUESTION_KEYS].sort());
});

test("saved guides without contacts still load, and the page shows them as made before contacts were collected", async () => {
  const g = (await readGuide("calendly"))!;
  assert.equal(g.contacts, undefined);
  assert.equal(providerHelpContacts(g.contacts), null);
});

test("a contact's claim is counted with the guide's claims, shown in the Markdown export, and its source is the claim's page", async () => {
  const g = (await readGuide("calendly"))!;
  const claim = { ...g.scopes[0].claim, id: "c900", sourceUrl: "https://developer.calendly.com/support" };
  const contact = { kind: "Q and A forum" as const, name: "Calendly Developer Community", url: "https://community.calendly.com", useFor: "API questions.", claim };
  const withContact = { ...g, contacts: [contact] };
  assert.ok(collectClaims(withContact).some((l) => l.where === "Contact: Calendly Developer Community"));
  assert.match(guideToMarkdown(withContact), /## Who to contact at Calendly when you are stuck\n\n- Q and A forum: \[Calendly Developer Community\]\(https:\/\/community\.calendly\.com\)/);
  assert.equal(providerHelpContacts(withContact.contacts)![0].source, "https://developer.calendly.com/support");
});
