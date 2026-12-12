import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { registrationLine, RegistrationCheckSchema, type RegistrationCheck } from "../guide/registration";
import { GuideSchema } from "../guide/schema";
import { upgradeGuide } from "../guide/store";
import { DAILY_LIMIT, addressesIn, checkRegistration, registerFor, registrationRefusal, savedRegistration, isMcpOnly, providerDomain, readSettings, shortMessage, testApp, withoutOffer } from "./registration";

const sample: RegistrationCheck = {
  result: "allowed", reason: null, addresses: [], metadataUrl: "https://acme.com/.well-known/oauth-authorization-server", endpoint: "https://acme.com/register",
  status: 201, message: null, redirectUri: "https://backend.composio.dev/cb", mcpOnly: false, deleted: false, checkedAt: "2026-12-10T12:00:00.000Z",
};

/** Run with its own data folder, holding `saved` as the saved results. Any web request fails the test. */
async function offline(saved: string | null, use: (file: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reg-"));
  const before = { dir: process.env.GUIDES_DATA_DIR, fetch: globalThis.fetch };
  const file = path.join(dir, "registrations.json");
  const sent: string[] = [];
  process.env.GUIDES_DATA_DIR = dir;
  globalThis.fetch = async (url) => {
    sent.push(String(url));
    throw new Error("no request may be sent");
  };
  try {
    if (saved !== null) await fs.writeFile(file, saved);
    await use(file);
    assert.deepEqual(sent, []);
  } finally {
    globalThis.fetch = before.fetch;
    if (before.dir === undefined) delete process.env.GUIDES_DATA_DIR;
    else process.env.GUIDES_DATA_DIR = before.dir;
    await fs.rm(dir, { recursive: true });
  }
}

test("the provider's domain is found, and shared hosts never count", () => {
  assert.equal(providerDomain("https://developers.acme.com/docs"), "acme.com");
  assert.equal(providerDomain("https://www.acme.co.uk"), "acme.co.uk");
  assert.equal(providerDomain("https://someone.github.io/x"), null);
  assert.equal(providerDomain("https://127.0.0.1/"), null);
  assert.equal(providerDomain(null), null);
});

test("a registration address is used only when it is https on the provider's own domain", () => {
  const from = (registration_endpoint: unknown) => readSettings("https://acme.com/m", 200, JSON.stringify({ registration_endpoint }), ["acme.com"]);
  assert.equal(from("https://auth.acme.com/register").offer?.endpoint, "https://auth.acme.com/register");
  for (const bad of ["https://evil.com/register", "https://acme.com.evil.com/register", "http://acme.com/register"]) {
    assert.equal(from(bad).offer, undefined);
    // The provider does name an address, so this must not become "not offered".
    const r = withoutOffer([from(bad)]);
    assert.deepEqual([r.result, r.reason, r.endpoint], ["not_checked", "other_domain", bad]);
  }
});

test("a settings address counts as answered only when it really answered", () => {
  const answer = (status: number, body = "") => readSettings("https://acme.com/m", status, body, ["acme.com"]).answer;
  assert.equal(answer(404), "none");
  assert.equal(answer(200, '{"issuer":"https://acme.com"}'), "none");
  assert.equal(answer(200, "<!doctype html><title>Acme</title>"), "none");
  assert.equal(answer(200, "<html><title>Just a moment...</title>"), "no_answer");
  assert.equal(answer(200, "{ cut off"), "no_answer");
  for (const status of [401, 403, 429, 500, 503]) assert.equal(answer(status), "no_answer");
});

test("not offered needs a real answer and no address that failed", () => {
  const result = (...answers: ("none" | "no_site" | "no_answer")[]) => withoutOffer(answers.map((answer) => ({ url: "https://acme.com/m", answer, status: null })));
  assert.equal(result("none", "no_site").result, "not_offered");
  assert.equal(result("none", "no_site").reason, null);
  assert.deepEqual([result("none", "no_answer").result, result("none", "no_answer").reason], ["no_clear_answer", "settings_unreachable"]);
  assert.equal(result("no_site", "no_site").result, "no_clear_answer", "a server that is offline finds no site anywhere");
  assert.equal(result("none", "no_site").addresses.length, 2);
});

test("MCP-only registrations are recognised by address or by granted permissions", () => {
  const offer = (endpoint: string, scopes: string[] = []) => ({ metadataUrl: "", endpoint, scopes });
  assert.equal(isMcpOnly(offer("https://mcp.acme.com/register"), null), true);
  assert.equal(isMcpOnly(offer("https://access.acme.com/mcp/register"), null), true);
  assert.equal(isMcpOnly(offer("https://acme.com/register"), "mcp:read mcp:write"), true);
  assert.equal(isMcpOnly(offer("https://acme.com/register", ["files.read"]), null), false);
  assert.equal(isMcpOnly(offer("https://acme.com/register"), null), false);
});

test("the request asks for no secret and holds no personal details", () => {
  assert.deepEqual(Object.keys(testApp("https://x.dev/cb")).sort(), ["client_name", "grant_types", "redirect_uris", "response_types", "token_endpoint_auth_method"]);
  assert.equal(testApp("x").token_endpoint_auth_method, "none");
});

test("a provider's error is shortened to plain text", () => {
  assert.equal(shortMessage('{"error":"x","error_description":"Not <b>allowed</b>\\n here"}'), "Not 'b'allowed'/b' here");
  assert.equal(shortMessage("<html>"), null);
  assert.equal(shortMessage(JSON.stringify({ message: "a".repeat(900) }))?.length, 200);
});

test("a provider that was already tried is never tried again, also after a refusal or no clear answer", async () => {
  for (const result of ["allowed", "refused", "no_clear_answer"] as const) {
    await offline(JSON.stringify({ "acme.com": { ...sample, result } }), async () => {
      assert.equal((await checkRegistration({ urls: ["https://www.acme.com"], checks: [], redirectUri: null })).result, result);
    });
  }
});

test("a check that could not run says why, sends nothing and never throws", async () => {
  const check = async (urls: string[]) => {
    const r = await checkRegistration({ urls, checks: [], redirectUri: null });
    RegistrationCheckSchema.parse(r);
    return [r.result, r.reason];
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    await offline("{ damaged", async () => {
      assert.deepEqual(await check(["https://www.acme.com"]), ["not_checked", "check_broke"]);
      assert.deepEqual(await check(["https://acme.github.io"]), ["not_checked", "no_provider_site"]);
    });
  } finally {
    console.warn = warn;
  }
  process.env.GUIDE_REGISTRATION = "off";
  try {
    await offline(null, async () => {
      assert.deepEqual(await check(["https://www.acme.com"]), ["not_checked", "switched_off"]);
    });
  } finally {
    delete process.env.GUIDE_REGISTRATION;
  }
});

test("not offered and the daily limit leave the provider's one attempt unused", async () => {
  const url = "https://acme.com/.well-known/oauth-authorization-server";
  const check = (body: string) => checkRegistration({ urls: ["https://acme.com"], checks: [], redirectUri: null }, async (domains) => [readSettings(url, 200, body, domains)]);
  await offline(null, async (file) => {
    const r = await check("{}");
    assert.equal(r.result, "not_offered");
    assert.deepEqual(r.addresses, [{ url, answer: "none", status: 200 }]);
    await assert.rejects(fs.access(file), "nothing is saved");
  });
  const full = JSON.stringify(Object.fromEntries(Array.from({ length: DAILY_LIMIT }, (_, i) => [`p${i}.com`, { ...sample, checkedAt: new Date().toISOString() }])));
  await offline(full, async (file) => {
    const r = await check('{"registration_endpoint":"https://acme.com/register"}');
    assert.deepEqual([r.result, r.reason, r.endpoint, r.redirectUri], ["not_checked", "daily_limit", "https://acme.com/register", null]);
    assert.equal((await check("{}")).result, "not_offered", "the limit is only for sending requests");
    assert.equal(await fs.readFile(file, "utf8"), full);
  });
});

test("the log line names the result and the reason", () => {
  assert.equal(registrationLine({ ...sample, mcpOnly: true }), "Creating an app without signing in: allowed, for the MCP server only (the provider returned a client ID)");
  assert.match(registrationLine({ ...sample, result: "not_checked", reason: "daily_limit" }), /not checked \(this server had already sent/);
});

test("the saved results match the schema and hold no client ID", async () => {
  const raw = await fs.readFile(path.join(process.cwd(), "data", "registrations.json"), "utf8");
  for (const t of Object.values(JSON.parse(raw))) {
    const r = RegistrationCheckSchema.parse(t);
    assert.ok(r.redirectUri, "only a check that sent a request may use up the attempt");
  }
  assert.doesNotMatch(raw, /client_id|client_secret|access_token/);
});

test("every saved guide loads, with or without the two checks", async () => {
  const dir = path.join(process.cwd(), "data", "guides");
  for (const f of await fs.readdir(dir)) {
    const raw = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
    GuideSchema.parse(upgradeGuide(raw));
    delete raw.registration;
    delete raw.consoleLook;
    GuideSchema.parse(raw);
  }
});

test("the walkthrough agent's registration request is sent only to an https address on the provider's domain that it read in this run, once", () => {
  const seen = new Set(addressesIn('{"registration_endpoint":"https://auth.acme.com/oauth/register/","issuer":"https://auth.acme.com"} See https://docs.acme.com/apps.'));
  assert.ok(seen.has("https://auth.acme.com/oauth/register"), "addresses are kept without a last slash");
  const ok = { address: "https://auth.acme.com/oauth/register", domains: ["acme.com"], seen, askedBefore: false };
  assert.equal(registrationRefusal(ok), null);
  assert.equal(registrationRefusal({ ...ok, address: "https://AUTH.acme.com/oauth/register/" }), null, "the same address written another way");
  assert.match(registrationRefusal({ ...ok, askedBefore: true }) ?? "", /already asked once/);
  assert.match(registrationRefusal({ ...ok, address: "http://auth.acme.com/oauth/register" }) ?? "", /https/);
  assert.match(registrationRefusal({ ...ok, address: "https://evil.example/register" }) ?? "", /not on the provider's own domain/);
  assert.match(registrationRefusal({ ...ok, address: "https://auth.acme.com/other/register" }) ?? "", /does not appear in any page/);
  assert.match(registrationRefusal({ ...ok, address: "not an address" }) ?? "", /full https address/);
});

test("the agent's request reuses the provider's saved result and never sends a second request", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reg-agent-"));
  const was = process.env.GUIDES_DATA_DIR;
  process.env.GUIDES_DATA_DIR = dir;
  try {
    await fs.writeFile(path.join(dir, "registrations.json"), JSON.stringify({ "acme.com": { ...sample, result: "refused", status: 400 } }));
    const r = await registerFor({ offer: { metadataUrl: "https://acme.com/x", endpoint: "https://acme.com/register", scopes: [] }, domains: ["acme.com"], redirectUri: "https://example.com/cb", addresses: [] });
    assert.deepEqual([r.result, r.status], ["refused", 400]);
    assert.equal((await savedRegistration(["other.com", "acme.com"]))?.result, "refused");
    assert.equal(await savedRegistration(["other.com"]), null);
  } finally {
    if (was === undefined) delete process.env.GUIDES_DATA_DIR;
    else process.env.GUIDES_DATA_DIR = was;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
