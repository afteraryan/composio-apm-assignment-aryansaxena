// Run with: npm test. What counts as private, how it is hidden from text, and when code decides the app was created.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLUR_SCRIPT, HIDDEN, hidePrivate, hidePrivateDeep, isPrivateLabel, labelPairsInText, looksPrivate, sawClientId } from "./private-blur";
import { executablePath } from "./browser";
import { KEY_LABELS, keyMoment, linksIn, stepLabelOk, type MomentFacts } from "./key-moments";
import { stepShots } from "../guide/walkthrough";
import { hideInboxSecrets } from "./signup";

const FAKE_CODE = "Xq7Lm2Pz9Rt4Vw8Ks1Nb3Hd6";

test("private by look: email addresses and long random codes, not words or placeholders", () => {
  assert.ok(looksPrivate("write to dev+typeform@inbox.test today"));
  assert.ok(looksPrivate(FAKE_CODE));
  assert.ok(looksPrivate("tok_9f8e7d6c5b4a3f2e1d0c"));
  assert.equal(looksPrivate("internationalization-and-localization"), false);
  assert.equal(looksPrivate("you@example.com"), false);
  assert.equal(looksPrivate("https://backend.composio.dev/api/v3/toolkits/auth/callback"), false);
  assert.equal(looksPrivate("Create your developer app"), false);
});

test("private labels name a secret, an ID, a user name or a code", () => {
  for (const l of ["Client ID", "Client secret:", "OAuth client ID", "API key", "Access token", "Username", "Email address", "Password *", "Verification code", "Consumer key", "Account name"]) assert.ok(isPrivateLabel(l), l);
  for (const l of ["Redirect URI", "App name", "Create a new app", "Scopes", "Website", "Forgot your password? Reset it here"]) assert.equal(isPrivateLabel(l), false, l);
});

test("label pairs in page text: on one line, or the label alone and the value on the next line", () => {
  assert.deepEqual(labelPairsInText("Client ID: abc123def\nOther"), [{ label: "Client ID", value: "abc123def" }]);
  assert.deepEqual(labelPairsInText("Client ID\n\nshortid1\nClient secret\nCopy\nRedirect URI\nhttps://x.dev/cb"), [{ label: "Client ID", value: "shortid1" }]);
  assert.deepEqual(labelPairsInText("Username\nTest Developer"), [{ label: "Username", value: "Test Developer" }]);
  assert.deepEqual(labelPairsInText("Login\nSign up\nGet started"), []);
  assert.deepEqual(labelPairsInText("clientId\nUnique identifier for the application, found in your account settings"), []);
});

test("text redaction hides known values, addresses, long codes and the value beside a private label", () => {
  const text = `Signed in as dev+typeform@inbox.test\nClient ID\nshortid1\nClient secret: ${FAKE_CODE}\nToken: abc\nRedirect URI\nhttps://backend.composio.dev/api/v3/toolkits/auth/callback\nYour code 482913 was accepted`;
  const out = hidePrivate(text, ["482913"]);
  for (const v of ["dev+typeform@inbox.test", "shortid1", FAKE_CODE, "482913"]) assert.ok(!out.includes(v), v);
  assert.ok(out.includes("Token: [hidden]"));
  assert.ok(out.includes("https://backend.composio.dev/api/v3/toolkits/auth/callback"));
  assert.ok(out.includes("Client ID\n[hidden]"));
  assert.ok(out.includes(HIDDEN));
  assert.equal(hidePrivate("Create a new app. Name it and save."), "Create a new app. Name it and save.");
});

test("stored objects stay valid and lose every private value", () => {
  const run = { report: { summary: `Typed dev@inbox.test and saw ${FAKE_CODE}` }, calls: [{ input: { text: "dev@inbox.test" }, n: 3 }], image: "A".repeat(2000) };
  const out = hidePrivateDeep(run, ["dev@inbox.test"]);
  assert.ok(!JSON.stringify(out).includes("dev@inbox.test"));
  assert.ok(!JSON.stringify(out).includes(FAKE_CODE));
  assert.equal(out.calls[0].n, 3);
  assert.equal(out.image, run.image);
});

test("code decides the app was created only when a client ID label has an ID value", () => {
  assert.ok(sawClientId([{ label: "Client ID", value: "a1b2c3d4e5" }]));
  assert.ok(sawClientId(labelPairsInText("Your app\nClient ID\n7f3a9c2e-11aa-4b2c-9d0e-123456789abc\nClient secret\n••••")));
  assert.equal(sawClientId([{ label: "Client ID", value: "Will be shown after you save" }]), false);
  assert.equal(sawClientId([{ label: "Client secret", value: FAKE_CODE }]), false);
  assert.equal(sawClientId(labelPairsInText("Create an app to get a client ID and secret.")), false);
});

test("the page script is valid JavaScript and carries the known values", () => {
  const js = BLUR_SCRIPT(["dev@inbox.test"]);
  assert.doesNotThrow(() => new Function(js));
  assert.ok(js.includes(JSON.stringify(["dev@inbox.test"])));
});

const facts = (o: Partial<MomentFacts>): MomentFacts => ({ failed: false, stoppedNow: false, clientIdNow: false, openedEmailLink: false, codePending: false, urlChanged: false, url: "https://admin.typeform.com/signup", messages: [], hasLoginFields: true, passwordTyped: false, primary: true, openedByAddress: false, ...o });

test("code marks the key moments, once each, and never failures or plain steps", () => {
  const none = new Set<string>();
  assert.equal(keyMoment(facts({ stoppedNow: true }), none), KEY_LABELS.personNeeded);
  assert.equal(keyMoment(facts({ stoppedNow: true }), new Set([KEY_LABELS.personNeeded])), KEY_LABELS.personNeeded, "once per way: code sets stoppedNow only on a way's first stop");
  assert.equal(keyMoment(facts({ clientIdNow: true }), none), KEY_LABELS.appRegistered);
  assert.equal(keyMoment(facts({ clientIdNow: true }), new Set([KEY_LABELS.appRegistered])), null);
  assert.equal(keyMoment(facts({ openedEmailLink: true }), none), KEY_LABELS.emailVerified);
  assert.equal(keyMoment(facts({ codePending: true, urlChanged: true }), none), KEY_LABELS.emailVerified);
  assert.equal(keyMoment(facts({ codePending: true, urlChanged: true, messages: ["Wrong code"] }), none), null);
  assert.equal(keyMoment(facts({ messages: ["This email address is not allowed. Use your work email."] }), none), KEY_LABELS.emailRefused);
  assert.equal(keyMoment(facts({ passwordTyped: true, urlChanged: true, url: "https://admin.typeform.com/workspaces", hasLoginFields: false }), none), KEY_LABELS.accountCreated);
  // Gmail, 13 December 2026: a page the agent opened by address, or an action on another method, is never an account.
  const after = { passwordTyped: true, urlChanged: true, url: "https://console.cloud.google.com/apis/library", hasLoginFields: false };
  assert.equal(keyMoment(facts({ ...after, openedByAddress: true }), none), null);
  assert.equal(keyMoment(facts({ ...after, primary: false }), none), null);
  assert.equal(keyMoment(facts({ passwordTyped: true, urlChanged: true, url: "https://admin.typeform.com/verify-email", hasLoginFields: false }), none), null);
  assert.equal(keyMoment(facts({ failed: true, openedEmailLink: true }), none), null);
  assert.equal(keyMoment(facts({ urlChanged: true, url: "https://admin.typeform.com/workspaces", hasLoginFields: false }), none), null);
  assert.equal(keyMoment(facts({}), none), null);
});

test("code accepts the guide step the agent names only for a working action that changed a page on that step's site", () => {
  const steps = [{ title: "Sign up", sites: ["https://admin.typeform.com/signup"] }, { title: "Create the app", sites: linksIn("Open [Developer apps](https://admin.typeform.com/account#/section/apps).") }];
  const ok = { step: 2, failed: false, changed: true, url: "https://admin.typeform.com/accounts/x/apps" };
  assert.ok(stepLabelOk(ok, steps, []));
  assert.equal(stepLabelOk({ ...ok, changed: false }, steps, []), false);
  assert.equal(stepLabelOk({ ...ok, failed: true }, steps, []), false);
  assert.equal(stepLabelOk({ ...ok, step: 3 }, steps, []), false);
  assert.equal(stepLabelOk({ ...ok, step: undefined }, steps, []), false);
  assert.equal(stepLabelOk({ ...ok, url: "https://platform.composio.dev/x" }, steps, []), false);
  assert.ok(stepLabelOk({ ...ok, step: 1, url: "https://www.typeform.com/x" }, [{ title: "a", sites: [] }], ["https://www.typeform.com"]));
});

test("under each step reached, the settled page after its last accepted action, with its moment in the video", () => {
  const calls = [
    { id: "s3", at: "2026-12-12T10:00:10Z", step: 1, screenshot: "s3.jpg", after: "s3-after.jpg" },
    { id: "s4", at: "2026-12-12T10:00:20Z", step: 1, screenshot: "s4.jpg" },
    { id: "s5", at: "2026-12-12T10:00:30Z", screenshot: "s5.jpg" },
    { id: "s9", at: "2026-12-12T10:01:00Z", step: 3, screenshot: "s9.jpg", after: "s9-after.jpg" },
  ];
  assert.deepEqual(stepShots(calls, "primary", { startedAtMs: Date.parse("2026-12-12T10:00:00Z"), durationMs: 50_000 }), [
    { step: 1, callId: "s4", screenshot: "s4.jpg", method: "primary", atMs: 20_000 },
    { step: 3, callId: "s9", screenshot: "s9-after.jpg", method: "primary", atMs: 50_000 },
  ]);
  assert.equal(stepShots(calls, "primary", null)[0].atMs, null);
});
test("inbox links are hidden, but a link to a site's home page does not cut other addresses on that site", () => {
  const links = ["https://www.typeform.com/", "https://admin.typeform.com/reset?token=abc123"];
  assert.equal(hideInboxSecrets("Opened https://www.typeform.com/developers/apps and https://admin.typeform.com/reset?token=abc123", links, []), "Opened https://www.typeform.com/developers/apps and [link from the email]");
});

test("in a real page: a label pairs with the value beside it, and with an ID-like value across words, never with a word in a sentence", { skip: !executablePath() && "no browser on this machine" }, async () => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: executablePath()!, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <p id="docs"><code>client_id</code> is your application's client_id. <code>scope</code> is a list of OAuth2 scopes separated by spaces.</p>
      <p>On redirect, your redirect URI will contain <code>access_token</code>, <code>token_type</code>, <code>expires_in</code>.</p>
      <div><span>Client ID</span><span>1234567890123456</span></div>
      <dl><dt>Client secret</dt><dd>abcdEFGHijkl</dd></dl>
      <div><span>Client ID</span>: <code>x1y2z3w4v5</code></div>
      <p><span>Client ID</span> is <code>157730590492196864</code></p>
    `);
    await page.evaluate(BLUR_SCRIPT([]));
    const pairs = (await page.evaluate("window.__agentBlur.pairs()")) as { label: string; value: string }[];
    const values = pairs.map((p) => p.value).sort();
    assert.deepEqual(values, ["1234567890123456", "157730590492196864", "abcdEFGHijkl", "x1y2z3w4v5"].sort());
    const all = (await page.evaluate("window.__agentBlur.values()")) as string[];
    for (const word of ["scope", "token_type", "expires_in"]) assert.ok(!all.includes(word), `${word} stays readable`);
  } finally {
    await browser.close();
  }
});

test("phone numbers and card numbers are private; IDs, dates, prices and timestamps are not (14 December 2026)", () => {
  for (const s of ["Call +1 415 555 0132", "We sent a code to +91 98765 43210", "(415) 555-0132", "415-555-0132", "4242 4242 4242 4242", "5555-5555-5555-4444", "4000056655665556"]) assert.ok(looksPrivate(s), s);
  for (const s of ["157730590492196864", "1765700000000", "2026-12-14", "$1,299.00", "version 1.65.2", "Code 482913"]) assert.equal(looksPrivate(s), false, s);
  for (const l of ["Phone", "Phone number", "Mobile number:", "Card number", "Credit card", "CVC", "CVV", "Expiry date", "MM / YY", "Name on card", "Cardholder name"]) assert.ok(isPrivateLabel(l), l);
  for (const l of ["Add a phone number to secure your account", "Payment method", "Billing address"]) assert.equal(isPrivateLabel(l), false, l);
  const out = hidePrivate("Phone: 98765 43210\nCard ending 4242 4242 4242 4242\nDiscord app 157730590492196864\nPosted at 1765700000000");
  assert.ok(!out.includes("98765 43210"));
  assert.ok(!out.includes("4242 4242 4242 4242"));
  assert.ok(out.includes("157730590492196864"));
  assert.ok(out.includes("1765700000000"));
});

test("in a real page: phone and card fields are blurred, by type, autocomplete, name or label", { skip: !executablePath() && "no browser on this machine" }, async () => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: executablePath()!, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <input id="a" type="tel" value="+1 415 555 0132">
      <input id="b" autocomplete="cc-number" value="4242424242424242">
      <input id="c" name="cvc" value="123">
      <label>Expiry date <input id="d" value="12/29"></label>
      <input id="e" name="company" value="Acme">
      <p id="f">We texted +44 7700 900123</p>
      <p id="g">Discord app 157730590492196864</p>
    `);
    await page.evaluate(BLUR_SCRIPT([]));
    const blurred = (await page.evaluate("[...document.querySelectorAll('[data-agent-private]')].map((e) => e.id)")) as string[];
    assert.deepEqual(blurred.sort(), ["a", "b", "c", "d"]);
    const all = (await page.evaluate("window.__agentBlur.values()")) as string[];
    assert.ok(all.includes("+44 7700 900123"));
    assert.ok(!all.some((v) => v.includes("157730590492196864")));
  } finally {
    await browser.close();
  }
});
