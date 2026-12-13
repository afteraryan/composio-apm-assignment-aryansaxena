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

test("provider contacts are listed with what to use them for, and Composio's page for the app comes first in its group", () => {
  const out = html([{ kind: "Forum", name: "Acme forum", url: "https://forum.acme.test", useFor: "How-to questions.", source: "https://acme.test/support" }], "https://docs.composio.dev/toolkits/acme");
  assert.ok(out.includes('href="https://forum.acme.test"'));
  assert.ok(out.includes("How-to questions."));
  assert.ok(out.indexOf("toolkits/acme") < out.indexOf(COMPOSIO_CONTACTS[0].url));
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
