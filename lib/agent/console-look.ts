/**
 * Opens the provider's developer console address without signing in, and records what a visitor sees.
 *
 * It only looks: it never types, clicks, signs in, accepts anything or tries to get past a bot check.
 * Code decides the result from what is visible on the page (judgeLook). When the signs do not settle it, it says "unclear".
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { noLook, type ConsoleLook } from "../guide/console-look";
import { browserMode, lookAtPage, type LookResult } from "./browser";

const DATA_DIR = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");
export const CONSOLE_LOOKS_DIR = path.join(DATA_DIR, "console-looks");

/** Words that bot checks show in place of the page. */
export const BOT_CHECK =
  /just a moment\.\.\.|attention required! \||checking your browser|press (and|&|&amp;) hold|(verify|confirm|prove|make sure|verifying)( that)? (you are|you're|you’re) (a |not a )?(human|robot|bot)|are you a (human|robot)|unusual traffic from your|complete the security check|performing security verification|prove your humanity/i;
const CHALLENGE_FRAME = /captcha|challenges\.cloudflare\.com|arkoselabs|funcaptcha|px-cloud|perimeterx|datadome/i;
/**
 * Words that only a block page shows: a bot-protection service's own refusal (Cloudflare, Akamai, Imperva, AWS
 * CloudFront) or a page that says the service is not offered in the visitor's country. Strict on purpose (Aryan,
 * 13 December 2026): a connection error, a timeout or an empty page is never read as a block, because code cannot tell
 * those from a site that is down.
 */
export const BLOCK_PAGE =
  /sorry, you have been blocked|you are unable to access [^.]{1,80}\. .{0,200}cloudflare|error(?: code)?:? 10(?:06|07|08|20)\b|access denied.{0,300}reference #\s?\d+\.[0-9a-f]+|request unsuccessful\. incapsula incident id|request blocked\..{0,200}cloudfront|(?:not|isn't|is not) available in your (?:country|region|location)|not available in your country or region/i;
/** A bot check replaces the page, so there is little else on it. */
const BOT_CHECK_MAX_TEXT = 1_500;

const IN = String.raw`(?:sign|log)[ -]?in`;
const SIGN_IN_HEADING = new RegExp(String.raw`^(?:please )?${IN}\b|\b${IN}(?: to| with| and continue)?(?: your)?(?: [\w.]+){0,3}(?: account)?$`, "i");
const SIGN_IN_BUTTON = new RegExp(String.raw`^${IN}$|^${IN} (?:to|with|using)\b|^continue with (?:google|apple|microsoft|email|github|sso)`, "i");
const SIGN_IN_ADDRESS = /^https?:\/\/(?:login|signin|sign-in|accounts?|auth|sso|id|identity)\.|\/(?:login|log-in|log_in|signin|sign-in|sign_in|servicelogin|sso)\b/i;
/** A sentence that says sign-in is needed, such as "You'll need to sign in to your Slack account to create an application". */
const SIGN_IN_NEEDED = /[^.!?]*\b(?:(?:need|have|must|required) (?:to )?(?:be )?|please (?:first )?|must (?:first )?)(?:sign|signed|log|logged)[ -]?in\b[^.!?]*[.!?]?/i;
/** Longer pages are articles: such a sentence there may be about something else. */
const SHORT_PAGE = 3_000;
const MIN_TEXT = 200;
const ERROR_PAGE = /\b404\b|\bnot found\b|(?:can't|can’t|cannot|couldn't|couldn’t) (?:be found|find)|doesn't exist|doesn’t exist|something went wrong|^error\b/i;

/** Text from a web page is untrusted: plain characters only, at most 200 of them. */
export function plainText(text: string): string | null {
  const clean = text.replace(/[‘’“”]/g, "'").replace(/[^\x20-\x7e]/g, " ").replace(/["<>]/g, "'").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 200) : null;
}

/** Decide what a page showed. `url` is the address that was asked for. */
export function judgeLook(url: string, { finalUrl, status, signs: s }: Omit<LookResult, "screenshot">): Pick<ConsoleLook, "result" | "why" | "pageText"> {
  const say = (result: ConsoleLook["result"], why: string, pageText: string | null = null) => ({ result, why, pageText: pageText && plainText(pageText) });
  const signInAddress = SIGN_IN_ADDRESS.test(finalUrl.split(/[?#]/)[0]);
  const signInHeading = [...s.headings, s.title].find((h) => SIGN_IN_HEADING.test(h));
  const signInButton = s.buttons.find((b) => SIGN_IN_BUTTON.test(b));

  if (s.passwordFields === 0 && s.text.length < BOT_CHECK_MAX_TEXT) {
    const blocked = [s.text, s.title].map((t) => t.match(BLOCK_PAGE)?.[0]).find(Boolean);
    if (blocked) return say("blocked", "The page is a block page: the site refuses this browser, or visitors from this country.", blocked);
    const words = [s.text, s.title].map((t) => t.match(new RegExp(`[^.!?]*(?:${BOT_CHECK.source})[^.!?]*[.!?]?`, "i"))?.[0]).find(Boolean);
    if (words) return say("bot_check", "The page shows the words of a bot check and little else.", words);
    if (s.nameFields === 0 && s.text.length < MIN_TEXT && s.frames.some((f) => CHALLENGE_FRAME.test(f))) return say("bot_check", "The page shows a bot check and little else.");
  }

  if (s.passwordFields > 0) return say("sign_in", "The page shows a password field.", signInHeading);
  if (s.nameFields > 0 && (signInAddress || signInHeading)) return say("sign_in", "The page shows a sign-in form.", signInHeading);
  if (signInAddress && signInButton) return say("sign_in", "The browser was sent to a sign-in page.", signInHeading ?? signInButton);

  if (status === null || status >= 400) return say("failed", status === null ? "The page gave no HTTP status." : `The page answered with HTTP ${status}.`, s.headings[0]);
  const error = s.text.length < SHORT_PAGE ? [...s.headings, s.title].find((h) => ERROR_PAGE.test(h)) : undefined;
  if (error) return say("failed", "The page loaded but shows an error.", error);

  const dialog = s.dialogs.find((d) => d.buttons.some((b) => SIGN_IN_BUTTON.test(b)));
  if (dialog) return say("sign_in", "A pop-up on the page asks for sign-in.", dialog.text);
  const needed = s.text.match(SIGN_IN_NEEDED)?.[0];
  if (needed && s.text.length < SHORT_PAGE) return say("sign_in", "The page says that sign-in is needed.", needed);

  if (signInAddress || signInHeading || signInButton || needed) return say("unclear", "The page mentions sign-in, but it is not clear that it requires it.", signInHeading ?? needed ?? signInButton);
  if (s.text.length < (s.headings.length ? MIN_TEXT / 2 : MIN_TEXT)) return say("unclear", "The page loaded with almost no text.");
  const depth = (u: string) => new URL(u).pathname.split("/").filter(Boolean).length;
  if (depth(url) > 0 && depth(finalUrl) === 0) return say("unclear", "The browser was sent to a home page instead of the address asked for.");
  return say("opened", "The page opened and does not ask for sign-in.", s.headings[0]);
}

/** Open the console address and judge it. Never throws. The screenshot is returned, not saved: see saveScreenshot. */
export async function lookAtConsole(url: string | null): Promise<{ look: ConsoleLook; image: Buffer | null }> {
  if (!url) return { look: noLook("The guide has no developer console address."), image: null };
  if (browserMode() === "off") return { look: noLook("The browser is switched off on this server.", url), image: null };
  const base = { url, checkedAt: new Date().toISOString(), screenshot: null };
  try {
    const seen = await lookAtPage(url);
    return { look: { ...base, ...judgeLook(url, seen), finalUrl: seen.finalUrl.split(/[?#]/)[0], status: seen.status, title: plainText(seen.signs.title) }, image: seen.screenshot };
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (/No Chrome or Edge found/.test(text)) return { look: noLook("This server has no browser.", url), image: null };
    const why = /timeout/i.test(text)
      ? "The page took too long to load."
      : /not public|not allowed|Not a valid URL|Only http/i.test(text)
        ? "The address is not a public web address, or led to one that is not."
        : "The page could not be loaded.";
    return { look: { ...base, result: "failed", why, pageText: null, finalUrl: null, status: null, title: null }, image: null };
  }
}

/** Keep the screenshot of a look, in place of the guide's earlier one. Returns the look with its file name. */
export async function saveScreenshot(slug: string, look: ConsoleLook, image: Buffer | null): Promise<ConsoleLook> {
  const file = `${slug}.jpg`;
  if (!image) {
    // A look that did not happen says nothing about the earlier screenshot, whose guide may be kept.
    if (look.result !== "not_checked") await fs.rm(path.join(CONSOLE_LOOKS_DIR, file), { force: true });
    return look;
  }
  await fs.mkdir(CONSOLE_LOOKS_DIR, { recursive: true });
  await fs.writeFile(path.join(CONSOLE_LOOKS_DIR, file), image);
  return { ...look, screenshot: file };
}
