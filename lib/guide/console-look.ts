/**
 * The console look: what a visitor who is not signed in sees at the provider's developer console address.
 * This file holds what is saved. lib/agent/console-look.ts opens the page and decides the result.
 */
import { z } from "zod";

export const ConsoleLookSchema = z.object({
  /**
   * opened: the page at this address showed without asking for sign-in (it may still ask at a later step).
   * failed: it did not load, or answered with an error. unclear: it loaded, but what it shows does not settle it.
   */
  result: z.enum(["opened", "sign_in", "bot_check", "blocked", "failed", "unclear", "not_checked"]),
  /** What decided the result, in one sentence written by code. */
  why: z.string(),
  /** The page's own words that decided it, shortened. Null when something else decided it. */
  pageText: z.string().nullable(),
  /** The address asked for. Null when the guide has none. */
  url: z.string().nullable(),
  /** Where the browser ended up, without the part after "?" or "#", which can hold one-time codes. */
  finalUrl: z.string().nullable(),
  /** HTTP status of the page. Null when it did not load. */
  status: z.number().nullable(),
  title: z.string().nullable(),
  /** File name in data/console-looks, served by /api/console-looks/<slug>. */
  screenshot: z.string().nullable(),
  checkedAt: z.string(),
});
export type ConsoleLook = z.infer<typeof ConsoleLookSchema>;

/** A look that did not happen. */
export function noLook(why: string, url: string | null = null): ConsoleLook {
  return { result: "not_checked", why, pageText: null, url, finalUrl: null, status: null, title: null, screenshot: null, checkedAt: new Date().toISOString() };
}

/** One line for the run log and the command line. */
export function consoleLine(c: ConsoleLook): string {
  return `Developer console without signing in: ${c.result.replaceAll("_", " ")}. ${c.why}`;
}
