/**
 * The test accounts' store (Aryan, 12 December 2026): one file per company, data/test-accounts/<slug>/accounts.json,
 * listing each test email address code signed up with, its site and date, and its password. Only the password is
 * encrypted; the addresses stay readable, so it is clear which test accounts exist. A later run logs back in with a
 * stored password; the agent never sees one: it writes a placeholder and code types the password.
 *
 * Kept from leaking by: AES-256-GCM encryption of each password with a key from TEST_ACCOUNTS_KEY (a Railway variable
 * on the server); the folder is readable by the app's user only, never by the browser's (scripts/prepare-data-dir.sh);
 * no route serves it; it is kept out of git and out of images; addresses are blurred and [hidden] everywhere the agent
 * looks and in everything stored. Locally, without the variable, a key file in data/test-accounts is used. On the
 * server without the variable, no password is stored (every run then makes a new account).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/** One test account. password: the encrypted password (base64 of nonce, tag and ciphertext). */
export type AccountEntry = { email: string; site: string; createdAt: string; password: string };

const dataDir = () => process.env.GUIDES_DATA_DIR ?? "data";
const deployed = () => process.env.GUIDE_DEPLOYED === "1";
const fileOf = (slug: string) => path.join(dataDir(), "test-accounts", slug, "accounts.json");

/** The 32-byte key: TEST_ACCOUNTS_KEY (base64 or hex), else locally a key file made once. Null when none may be used. */
async function key(): Promise<Buffer | null> {
  const env = process.env.TEST_ACCOUNTS_KEY?.trim();
  if (env) {
    const k = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, "hex") : Buffer.from(env, "base64");
    return k.length === 32 ? k : null;
  }
  if (deployed()) return null;
  const file = path.join(dataDir(), "test-accounts", ".key");
  const have = await fs.readFile(file).catch(() => null);
  if (have?.length === 32) return have;
  const made = randomBytes(32);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, made, { mode: 0o600 });
  return made;
}

/** Encrypt one password: base64 of a 12-byte nonce, the 16-byte tag, then the ciphertext. */
export function sealPassword(password: string, k: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(password, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

/** Decrypt one password; throws when the key is wrong or the value was changed. */
export function openPassword(sealed: string, k: Buffer): string {
  const data = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", k, data.subarray(0, 12));
  d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString("utf8");
}

/** The file's entries. Entries from before 12 December 2026 (a plain password, or no encrypted one) are left out. */
async function read(slug: string): Promise<AccountEntry[]> {
  const raw = JSON.parse(await fs.readFile(fileOf(slug), "utf8").catch(() => "[]")) as unknown;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is AccountEntry => !!e && typeof e === "object" && typeof (e as AccountEntry).email === "string" && typeof (e as AccountEntry).password === "string" && !("inboxPassword" in e) && isSealed((e as AccountEntry).password));
}
const isSealed = (v: string) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, "base64").length > 28;

async function write(slug: string, entries: AccountEntry[]): Promise<void> {
  await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true, mode: 0o700 });
  await fs.writeFile(fileOf(slug), JSON.stringify(entries, null, 2), { mode: 0o600 });
}

/**
 * Drop entries from before this store, which held passwords unencrypted and are no longer of use. Run at the start of
 * every sign-up, so after one run per company no plain password is left.
 */
export async function dropPlainPasswords(slug: string): Promise<void> {
  const raw = await fs.readFile(fileOf(slug), "utf8").catch(() => null);
  if (raw === null) return;
  const kept = await read(slug);
  if (JSON.stringify(kept, null, 2) !== raw) await write(slug, kept);
}

/** The stored password for this company's test address, or null. */
export async function storedPassword(slug: string, email: string): Promise<string | null> {
  const k = await key();
  if (!k) return null;
  const e = (await read(slug)).find((x) => x.email.toLowerCase() === email.toLowerCase());
  if (!e) return null;
  try {
    return openPassword(e.password, k);
  } catch {
    return null;
  }
}

/**
 * Store the password code made for a test address, only when none is stored for it yet: a failed sign-up with a new
 * password must not replace the password of an account that already exists. Returns whether it was stored.
 */
export async function storePassword(slug: string, email: string, password: string, site: string): Promise<boolean> {
  const k = await key();
  if (!k) return false;
  const entries = await read(slug);
  if (entries.some((x) => x.email.toLowerCase() === email.toLowerCase())) return false;
  await write(slug, [...entries, { email, site, createdAt: new Date().toISOString(), password: sealPassword(password, k) }]);
  return true;
}
