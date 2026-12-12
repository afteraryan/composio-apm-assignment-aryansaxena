// Run with: npm test. The test accounts' store: addresses readable, passwords encrypted, never replaced, old plain ones dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { dropPlainPasswords, openPassword, sealPassword, storePassword, storedPassword } from "./account-store";

function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  return fn().finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
}

test("a password is encrypted, and only the right key opens it", () => {
  const k = randomBytes(32);
  const sealed = sealPassword("made-up-value", k);
  assert.ok(!Buffer.from(sealed, "base64").toString("latin1").includes("made-up-value"));
  assert.equal(openPassword(sealed, k), "made-up-value");
  assert.throws(() => openPassword(sealed, randomBytes(32)));
});

test("the address stays readable, the password does not, and a stored one is never replaced", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "accounts-"));
  await withEnv({ GUIDES_DATA_DIR: dir, TEST_ACCOUNTS_KEY: randomBytes(32).toString("base64"), GUIDE_DEPLOYED: undefined }, async () => {
    assert.equal(await storedPassword("acme", "me+acme-1@x.dev"), null);
    assert.equal(await storePassword("acme", "me+acme-1@x.dev", "first-made-up", "https://acme.dev"), true);
    assert.equal(await storePassword("acme", "ME+acme-1@x.dev", "second-made-up", "https://acme.dev"), false);
    assert.equal(await storedPassword("acme", "me+acme-1@x.dev"), "first-made-up");
    const file = readFileSync(path.join(dir, "test-accounts", "acme", "accounts.json"), "utf8");
    assert.ok(file.includes("me+acme-1@x.dev"), "the address is readable");
    assert.ok(!file.includes("first-made-up"), "the password is not");
  });
});

test("passwords saved unencrypted before the store are dropped at the start of a run", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "accounts-"));
  await withEnv({ GUIDES_DATA_DIR: dir, TEST_ACCOUNTS_KEY: randomBytes(32).toString("base64"), GUIDE_DEPLOYED: undefined }, async () => {
    mkdirSync(path.join(dir, "test-accounts", "acme"), { recursive: true });
    const file = path.join(dir, "test-accounts", "acme", "accounts.json");
    writeFileSync(file, JSON.stringify([{ site: "https://acme.dev", email: "me+acme@x.dev", password: "oldPlainMadeUpAa1!", createdAt: "t" }]));
    await storePassword("acme", "me+acme-2@x.dev", "kept-made-up", "https://acme.dev");
    await dropPlainPasswords("acme");
    const now = readFileSync(file, "utf8");
    assert.ok(!now.includes("oldPlainMadeUpAa1!"));
    assert.equal(await storedPassword("acme", "me+acme-2@x.dev"), "kept-made-up");
  });
});

test("on the server without TEST_ACCOUNTS_KEY no password is stored", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "accounts-"));
  await withEnv({ GUIDES_DATA_DIR: dir, TEST_ACCOUNTS_KEY: undefined, GUIDE_DEPLOYED: "1" }, async () => {
    assert.equal(await storePassword("acme", "me@x.dev", "made-up", "https://acme.dev"), false);
    assert.equal(await storedPassword("acme", "me@x.dev"), null);
    assert.ok(!existsSync(path.join(dir, "test-accounts", ".key")));
  });
});
