// Run with: npm test. Offline tests of the page reader's text extraction and URL recognition.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertPublicUrl, hiddenText, htmlToText, safeGet, searchRaw, waitFor429 } from "./web";
import { metadataHosts, metadataNote } from "./oauth-metadata";
import { oauthFileOf } from "./context";
import { hasPlainDataShape, vanillaIds, zendeskIds } from "./forums";

test("a forum page whose posts are only in <noscript> gives text through hiddenText", () => {
  const html = `<html><head><title>T</title></head><body><div id="app"></div>
    <noscript id="fallbackPageContent"><h1>How quickly does an app get approved?</h1>
    <div class="userContent"><p>We generally get to all production requests within a few business days. I've expedited your request though.</p></div>
    </noscript><script>window.x=1</script></body></html>`;
  assert.equal(htmlToText(html).text.includes("business days"), false, "the normal reader drops noscript");
  assert.ok(hiddenText(html).includes("within a few business days"));
});

test("JSON-LD forum posts give text with author and date", () => {
  const ld = {
    "@context": "https://schema.org",
    "@type": "DiscussionForumPosting",
    headline: "Review time",
    text: "<p>Our app was approved after 9 days.</p>",
    author: { "@type": "Person", name: "dev1" },
    datePublished: "2025-03-04T10:00:00Z",
    comment: [{ "@type": "Comment", text: "Mine took two weeks.", author: { name: "dev2" }, dateCreated: "2025-03-05" }],
  };
  const html = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
  const t = hiddenText(html);
  assert.ok(t.includes("Our app was approved after 9 days."));
  assert.ok(t.includes("dev1, 2025-03-04"));
  assert.ok(t.includes("Mine took two weeks."));
});

test("broken JSON-LD is skipped without an error", () => {
  assert.equal(hiddenText(`<script type="application/ld+json">{not json</script>`), "");
});

test("searchRaw finds text inside escaped script data", () => {
  const raw = `<script>var d={"body":"<p>We generally get to all production requests within a few business days.<\\/p>","u":"https:\\/\\/x.com"};</script>`;
  const hits = searchRaw(raw, "business days");
  assert.equal(hits.length, 1);
  assert.ok(hits[0].includes("within a few business days."));
  assert.ok(!hits[0].includes("<p>"));
});

test("forum and help centre URL shapes are recognised", () => {
  assert.deepEqual(vanillaIds(new URL("https://community.example.com/en/discussion/11597/how-quickly")), { discussion: "11597" });
  assert.deepEqual(vanillaIds(new URL("https://community.example.com/en/discussion/comment/11598")), { comment: "11598" });
  assert.deepEqual(zendeskIds(new URL("https://support.example.com/hc/en-us/articles/23926564536471-How-Do-I")), { kind: "article", id: "23926564536471", locale: "en-us" });
  assert.deepEqual(zendeskIds(new URL("https://help.example.com/hc/nl/community/posts/6227440882711-Ignored")), { kind: "post", id: "6227440882711", locale: "nl" });
  assert.deepEqual(zendeskIds(new URL("https://support.example.com/hc/articles/23926564536471")), { kind: "article", id: "23926564536471", locale: null });
  assert.equal(hasPlainDataShape(new URL("https://docs.example.com/api/oauth")), false);
});

test("reserved addresses are blocked, and the web hosting beside them is not", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "192.0.0.8", "192.0.2.1"]) await assert.rejects(assertPublicUrl(`https://${ip}/`));
  await assertPublicUrl("https://192.0.66.150/"); // slack.dev
});

test("a site that answers 429 is asked again after the wait it asks for", async () => {
  assert.equal(waitFor429("3", 0), 3000);
  assert.equal(waitFor429(null, 1), 10_000);
  assert.equal(waitFor429("3600", 0), 20_000);
  assert.equal(waitFor429(new Date(8000).toUTCString(), 0, 1000), 7000);
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => (++calls === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "0" } }) : new Response("the page"))) as typeof fetch;
  try {
    const r = await safeGet("https://93.184.216.34/docs");
    assert.deepEqual([r.status, r.body, calls], [200, "the page", 2]);
  } finally {
    globalThis.fetch = real;
  }
});

test("OAuth metadata is looked for on the provider's own site, MCP auth hosts included, never on sandbox hosts", () => {
  const pages = [
    { url: "https://docs.acme.com/oauth", text: "Use https://signin-auth.acme.com/x, https://mcp-auth.acme.com/, https://oauth2-sandbox.acme.com/ or https://auth.other.com" },
    { url: "https://other.com/acme", text: "" },
  ];
  const found = metadataHosts("Acme (Acme Bank)", null, pages);
  assert.equal(found[0], "signin-auth.acme.com");
  assert.ok(found.includes("mcp-auth.acme.com"), "an MCP server's own OAuth server is kept: the writer chooses");
  assert.ok(found.includes("oauth2.acme.com") && found.includes("acme.com"));
  assert.ok(found.every((h) => h.endsWith("acme.com") && !/sandbox/.test(h)));
  assert.deepEqual(metadataHosts("Unknown", null, pages), []);
});

test("every OAuth settings file read goes to the writer as evidence, with what it lists, and none is forced", () => {
  const a = oauthFileOf("https://oauth.acme.com/.well-known/oauth-authorization-server", JSON.stringify({ issuer: "https://oauth.acme.com", authorization_endpoint: "https://oauth.acme.com/authorize", token_endpoint: "https://oauth.acme.com/token" }))!;
  const b = oauthFileOf("https://mcp.acme.com/.well-known/oauth-authorization-server", JSON.stringify({ issuer: "https://mcp-auth.acme.com", authorization_endpoint: "https://mcp-auth.acme.com/authorize", token_endpoint: "https://mcp-auth.acme.com/token", registration_endpoint: "https://mcp-auth.acme.com/register" }))!;
  assert.equal(a.registration, null);
  assert.equal(b.registration, "https://mcp-auth.acme.com/register");
  assert.equal(oauthFileOf("https://x.com/a", "<html>"), null);
  assert.equal(oauthFileOf("https://x.com/a", JSON.stringify({ issuer: "https://x.com" })), null, "no authorize and no token: not a settings file");
  const note = metadataNote([a, b]);
  assert.ok(note.includes("registration address none") && note.includes("registration address https://mcp-auth.acme.com/register"));
  assert.ok(note.includes("the server that serves the route your steps describe"));
  assert.ok(!/give both/i.test(note), "no order to paste one file's addresses");
  assert.equal(metadataNote([]), "");
});

test("the browser is started without the server's secrets", async () => {
  const { browserEnv } = await import("./browser");
  const env = browserEnv({ PATH: "/usr/bin", HOME: "/home/node", ANTHROPIC_API_KEY: "sk-ant-x", ADMIN_SECRET: "s", NTFY_TOPIC: "t", RAILWAY_TOKEN: "r" });
  assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/home/node" });
});
