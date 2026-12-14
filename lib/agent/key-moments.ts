/**
 * Which saved screenshots are evidence (Aryan, 12 December 2026): code marks the calls that show a valuable moment, so
 * the evidence page shows only those. The model never sets the mark. Every screenshot is still kept for the
 * step-by-step player.
 *
 * Valuable: the account created, the email verified, the app registered, the page where a person is needed, and a
 * site's refusal of the email. Each mark is given once per run, to the first call that shows it, except the page where
 * a person is needed: that is given once per way, to the call where code closed the way (lib/agent/signup-rules.ts).
 */

import { sameSite } from "./signup-rules";

/** The labels of call.key, in plain words for the evidence page. */
export const KEY_LABELS = {
  accountCreated: "Account created",
  emailVerified: "Email verified",
  appRegistered: "App registered",
  personNeeded: "A person is needed here",
  emailRefused: "The site refused the email",
  /** The look-only agent (no account): the first page that asked it to sign in. */
  stoppedAtSignIn: "Stopped at sign-in",
} as const;
export type KeyLabel = (typeof KEY_LABELS)[keyof typeof KEY_LABELS];

/** What code saw after one action, once the page settled. */
export type MomentFacts = {
  /** The call failed or was refused. */
  failed: boolean;
  /** Code closed the agent's way at this call (CAPTCHA, phone, card, file). True once per way. */
  stoppedNow: boolean;
  /** The page shows a client ID with its value, for the first time in the run. */
  clientIdNow: boolean;
  /** This call opened a link from an email. */
  openedEmailLink: boolean;
  /** A code from the inbox was typed earlier in the run and not yet accepted. */
  codePending: boolean;
  /** The page address changed with this call. */
  urlChanged: boolean;
  /** The page's address. */
  url: string;
  /** Messages the page shows to the person filling it in (alerts, field errors). */
  messages: string[];
  /** The page still has a password or email field. */
  hasLoginFields: boolean;
  /** The password was typed earlier in the run. */
  passwordTyped: boolean;
  /** The action is on the primary method, the only one that signs up. */
  primary: boolean;
  /**
   * The agent chose the address itself (navigate, read_doc). Such a page never proves an account: Gmail, 13 December
   * 2026, a Cloud Console page opened by address had no login form and was marked "Account created" though no account
   * was made. See accountMarkHolds in lib/guide/walkthrough.ts, which applies the same rule to saved runs.
   */
  openedByAddress: boolean;
};

const SIGNUP_PATH = /sign[-_]?up|sign[-_]?in|log[-_]?in|register|verify|confirm|auth|password|join|create[-_]?account/i;
const REFUSED = /e-?mail/i;
const REFUSED_WHY = /not (?:allowed|accepted|supported|valid)|invalid|can(?:no|')t be used|isn't|is not|use (?:a|your) (?:work|business|company)|personal|disposable|blocked|already (?:in use|exists|registered|taken)/i;

/** The key moment a call shows, or null. `given` holds the labels already given in this run. */
export function keyMoment(f: MomentFacts, given: ReadonlySet<string>): KeyLabel | null {
  const first = (l: KeyLabel) => (given.has(l) ? null : l);
  if (f.stoppedNow) return KEY_LABELS.personNeeded;
  if (f.clientIdNow) return first(KEY_LABELS.appRegistered);
  if (f.failed) return null;
  if (f.messages.some((m) => REFUSED.test(m) && REFUSED_WHY.test(m))) return first(KEY_LABELS.emailRefused);
  if (f.openedEmailLink || (f.codePending && f.urlChanged && !f.messages.length)) {
    const l = first(KEY_LABELS.emailVerified);
    if (l) return l;
  }
  let path = "";
  try {
    path = new URL(f.url).pathname + new URL(f.url).hostname.split(".")[0];
  } catch {
    return null;
  }
  if (f.primary && !f.openedByAddress && (f.passwordTyped || given.has(KEY_LABELS.emailVerified)) && f.urlChanged && !f.hasLoginFields && !SIGNUP_PATH.test(path)) return first(KEY_LABELS.accountCreated);
  return null;
}

/** A guide step for the browser agent: its title, and the sites its instructions link to. */
export type GuideStepHint = { title: string; sites: string[] };

/**
 * Whether code accepts the guide step the agent named for an action. Accepted only when the action worked and changed
 * the page (its address or what it shows), the step exists, and the page is on a site of that step or of the provider.
 */
export function stepLabelOk(
  a: { step: number | undefined; failed: boolean; changed: boolean; url: string },
  steps: GuideStepHint[],
  providerSites: string[],
): boolean {
  if (a.step === undefined || !Number.isInteger(a.step) || a.step < 1 || a.step > steps.length) return false;
  if (a.failed || !a.changed) return false;
  return [...steps[a.step - 1].sites, ...providerSites].some((s) => sameSite(a.url, s));
}

/** The links in a step's instructions, written as [text](url). */
export function linksIn(text: string): string[] {
  return [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
}
/**
 * Whether code keeps the stage the agent named for an action: a name of 1 to 4 words, for an action that worked and
 * changed the page, on a site of the provider or of one of the guide's steps.
 */
export function stageLabelOk(a: { stage: unknown; failed: boolean; changed: boolean; url: string }, steps: GuideStepHint[], providerSites: string[]): boolean {
  if (typeof a.stage !== "string" || !a.stage.trim() || a.stage.trim().split(/\s+/).length > 4) return false;
  if (a.failed || !a.changed) return false;
  return [...steps.flatMap((s) => s.sites), ...providerSites].some((s) => sameSite(a.url, s));
}