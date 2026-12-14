import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { HelpContacts } from "./HelpContacts";
import { COMPOSIO_CONTACTS } from "@/lib/guide/composio-contacts";

const html = (contacts: Parameters<typeof HelpContacts>[0]["providerContacts"], toolkitUrl: string | null = null) =>
  renderToStaticMarkup(<HelpContacts providerName="Acme" providerLogo={null} providerContacts={contacts} composioToolkitUrl={toolkitUrl} />);

test("a guide made before contacts were collected says so and still lists Composio's contacts", () => {
  const out = html(null);
  assert.match(out, /made before contacts were collected/);
  for (const c of COMPOSIO_CONTACTS) assert.ok(out.includes(c.url), c.url);
});

test("a guide with an empty list says no contact was found", () => {
  assert.match(html([]), /No developer contact for Acme was found/);
});

test("provider contacts show their kind and link but not what to use them for, and Composio's page for the app comes first in its group", () => {
  const out = html([{ kind: "Q and A forum", name: "Acme forum", url: "https://forum.acme.test", useFor: "How-to questions.", source: "https://acme.test/support" }], "https://docs.composio.dev/toolkits/acme");
  assert.ok(out.includes('href="https://forum.acme.test"'));
  assert.ok(out.includes("Q and A forum"));
  assert.ok(!out.includes("How-to questions."));
  assert.ok(out.indexOf("toolkits/acme") < out.indexOf(COMPOSIO_CONTACTS[0].url));
});

test("every contact kind gets its own icon, and an unknown kind gets the 'other' icon", () => {
  const kinds = ["Review team", "Q and A forum", "Community chat", "Bug report", "Support form or email", "Paid support", "Status page", "Other"];
  const out = html(kinds.map((kind, i) => ({ kind, name: `c${i}`, url: `https://acme.test/${i}`, useFor: "", source: "https://acme.test" })), "https://docs.composio.dev/toolkits/acme");
  const icons = [...out.matchAll(/data-icon="([a-z]+)"/g)].map((m) => m[1]);
  // 8 provider kinds, then Composio's docs page and its 5 own contacts.
  assert.deepEqual(icons, ["shield", "forum", "chat", "bug", "form", "paid", "status", "other", "docs", "mail", "chat", "bug", "alert", "status"]);
  assert.match(html([{ kind: "Something new", name: "x", url: "https://acme.test", useFor: "", source: "https://acme.test" }]), /data-icon="other"/);
});

test("every Composio contact links to a Composio address and names its source", () => {
  for (const c of COMPOSIO_CONTACTS) {
    assert.match(c.url, /^(https:\/\/([a-z.]*composio\.dev|discord\.gg\/composio|github\.com\/ComposioHQ)|mailto:[a-z]+@composio\.dev)/);
    assert.match(c.source, /^https:\/\//);
  }
});

test("when Composio cannot connect the app, Composio's contacts are left out", () => {
  const out = renderToStaticMarkup(<HelpContacts providerName="Acme" providerLogo={null} providerContacts={[]} composioToolkitUrl={null} composioShown={false} />);
  for (const c of COMPOSIO_CONTACTS) assert.ok(!out.includes(c.url), c.url);
});
