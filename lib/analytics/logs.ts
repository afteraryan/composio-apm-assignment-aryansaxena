/**
 * Copies the server's console output to PostHog Logs. Started once from instrumentation.ts.
 *
 * Without POSTHOG_KEY it does nothing: console is left untouched. With a key, every console.log, info, warn, error and
 * debug call still prints as before (Railway's log view is unchanged), and a copy is handed to posthog-node, which
 * batches records and sends them in the background. A copy that fails is dropped; nothing here throws or waits.
 *
 * Before a copy leaves the server, the values of the secret variables below are replaced, and email addresses are
 * replaced (the walkthrough signs up with Gmail plus addresses).
 */
import { format } from "node:util";
import type { PostHog } from "posthog-node";
import { analyticsConfig } from "./config";
import { getClient } from "./server";

type Method = "log" | "info" | "warn" | "error" | "debug";
const LEVEL: Record<Method, "info" | "warn" | "error" | "debug"> = { log: "info", info: "info", warn: "warn", error: "error", debug: "debug" };

const SECRET_VARS = ["ANTHROPIC_API_KEY", "ADMIN_SECRET", "NTFY_TOPIC", "POSTHOG_KEY", "GMAIL_ADDRESS", "GMAIL_APP_PASSWORD", "TEST_ACCOUNTS_KEY"];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const MAX_BODY = 8000;
const EARLY_MAX = 200;

/** The text that is sent: secrets and email addresses replaced, cut to a fixed length. */
export function scrubLog(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const name of SECRET_VARS) {
    const v = env[name]?.trim();
    if (v && v.length >= 6) out = out.split(v).join(`[${name}]`);
  }
  out = out.replace(EMAIL, "[email]");
  return out.length > MAX_BODY ? `${out.slice(0, MAX_BODY)} [cut]` : out;
}

let installed = false;

export function mirrorConsoleToPostHog(): void {
  if (installed || !analyticsConfig()) return;
  installed = true;
  let client: PostHog | null = null;
  // Lines printed while posthog-node loads wait here, up to a limit.
  let early: { body: string; level: (typeof LEVEL)[Method] }[] | null = [];
  let inside = false;

  const ship = (level: (typeof LEVEL)[Method], args: unknown[]) => {
    if (inside) return; // a log printed by posthog-node itself while it sends
    inside = true;
    try {
      const body = scrubLog(format(...args));
      if (/^\[PostHog/i.test(body)) return;
      if (client) client.captureLog({ body, level });
      else if (early && early.length < EARLY_MAX) early.push({ body, level });
    } catch {
      /* drop the copy */
    } finally {
      inside = false;
    }
  };

  for (const method of Object.keys(LEVEL) as Method[]) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      ship(LEVEL[method], args);
    };
  }

  void getClient()
    .then((c) => {
      client = c;
      const waiting = early ?? [];
      early = null;
      if (c) for (const r of waiting) c.captureLog(r);
    })
    .catch(() => {
      early = null;
    });
}
