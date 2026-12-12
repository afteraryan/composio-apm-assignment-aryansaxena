/**
 * The admin secret (ADMIN_SECRET). It is used in two ways:
 *  - API calls and re-runs send it in the header x-admin-secret;
 *  - the private spend page has a login form (a POST, so the secret never appears in an address). A correct password sets
 *    a cookie that holds HMAC-SHA256(ADMIN_SECRET, "admin-cookie-v1") in hex, never the secret itself.
 * Everything is compared in constant time. When the secret is not set, or is shorter than MIN_SECRET_LENGTH, nothing is
 * authorised (a short one is a guessable one) and a warning is logged once.
 *
 * Wrong passwords are limited crudely, in memory and for the whole server: MAX_FAILED_LOGINS failed attempts within
 * LOGIN_WINDOW_MS and the login answers 429 until the oldest attempt is outside the window.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isDeployed } from "./config";

export const ADMIN_COOKIE = "admin_session";
export const MIN_SECRET_LENGTH = 24;
export const MAX_FAILED_LOGINS = 10;
export const LOGIN_WINDOW_MS = 10 * 60_000;

let warnedShort = false;

/** The configured secret, or null when it is unset or too short to trust. */
export function adminSecret(): string | null {
  const s = process.env.ADMIN_SECRET;
  if (!s) return null;
  if (s.length < MIN_SECRET_LENGTH) {
    if (!warnedShort) {
      warnedShort = true;
      console.warn(`[admin] ADMIN_SECRET is shorter than ${MIN_SECRET_LENGTH} characters, so the admin login, the spend page and re-runs are turned off. Set a longer secret.`);
    }
    return null;
  }
  return s;
}

/** Constant-time comparison: both sides are hashed first, so the length does not leak either. */
export function secretMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!expected || !provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** True when the x-admin-secret header holds the secret. */
export const isAdminSecret = (provided: string | null | undefined): boolean => secretMatches(provided, adminSecret());

/** What the session cookie holds for a secret. */
export const cookieTokenFor = (secret: string): string => createHmac("sha256", secret).update("admin-cookie-v1").digest("hex");

/** True when the cookie value is the token for the configured secret. */
export function isAdminCookie(provided: string | null | undefined): boolean {
  const secret = adminSecret();
  return !!secret && secretMatches(provided, cookieTokenFor(secret));
}

/** True when this request may use admin actions. Locally (not deployed) the admin page needs no secret. */
export function isAdmin(creds: { header?: string | null; cookie?: string | null }, opts: { openLocally?: boolean } = {}): boolean {
  if (!isDeployed() && opts.openLocally) return true;
  return isAdminSecret(creds.header) || isAdminCookie(creds.cookie);
}

// Failed login attempts, as times. In memory on purpose: a restart clears them, which is fine for a crude limit.
const failedLogins: number[] = [];

export function loginBlocked(now = Date.now()): boolean {
  while (failedLogins.length && now - failedLogins[0] > LOGIN_WINDOW_MS) failedLogins.shift();
  return failedLogins.length >= MAX_FAILED_LOGINS;
}

export function noteFailedLogin(now = Date.now()): void {
  failedLogins.push(now);
}

/** For tests. */
export function resetLoginLimit(): void {
  failedLogins.length = 0;
}
