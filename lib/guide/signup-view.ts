/**
 * The sign-up try as the pages show it: a short label per call, the call where code stopped the agent, and plain words
 * for the outcome. Shared by the run page (lib/run-view/walkthrough.ts), the guide page and the evidence page.
 * Pure: the same calls always give the same words.
 */
import { PERSON_REASONS, SIGN_UP_OUTCOMES, signUpEnding, signUpReached, type LoggedCall, type SignUp } from "./walkthrough";

export type SignUpOutcome = keyof typeof SIGN_UP_OUTCOMES;
export type PersonReason = keyof typeof PERSON_REASONS;

/** Why a person is needed, in two or three words, for the method's result. */
export const PERSON_SHORT: Record<PersonReason, string> = {
  human_check: "human check",
  phone: "phone number",
  card: "card details",
  file_upload: "document upload",
  site_blocked: "site blocked our browser",
};

/** The short neutral tag of an outcome that is not a success (the evidence page and the stop frame). */
export const SIGN_UP_TAG: Record<Exclude<SignUpOutcome, "account_created" | "app_created">, string> = {
  needs_person: "needs a person",
  email_refused: "email refused",
  blocked: "blocked by the site",
  stuck: "did not work",
  failed: "did not work",
};

/** One short sentence for the outcome, for the evidence page. Never the agent's own summary. */
export function signUpSentence(s: Pick<SignUp, "outcome" | "stop"> & { label?: string | null; appCreatedAt?: string | null; calls?: { key?: string }[] }): string {
  // An account code saw made, then a stop: both facts, in the order they happened.
  if (s.outcome !== "app_created" && s.outcome !== "account_created" && signUpReached(s).has("Account created")) {
    const ending = signUpEnding(s);
    return ending ? `Our agent created an account, then was ${ending.replace(/^did not work/, "unable to go on")}.` : "Our agent created an account.";
  }
  switch (s.outcome) {
    case "app_created":
      return "Our agent created an account and registered an OAuth app.";
    case "account_created":
      return "Our agent created an account.";
    case "needs_person":
      return s.stop ? `Our agent started to sign up. A person is needed to go on: ${PERSON_REASONS[s.stop.reason]}.` : s.label ? `Our agent started to sign up. A person is needed to go on: ${s.label}.` : "Our agent started to sign up. A person is needed to go on.";
    case "email_refused":
      return "Our agent started to sign up, and the site refused its email address.";
    case "blocked":
      return s.label ? `Our agent started to sign up, and the site stopped it: ${s.label}.` : "Our agent started to sign up, and the site stopped it.";
    case "stuck":
      return "Our agent started to sign up, but could not finish.";
    case "failed":
      return "The sign-up try stopped with an error before it finished.";
  }
}

const STOP_LINE = /^STOPPED BY RULE:\s*(.+?)\.?\s*(?:Do nothing more.*)?$/m;

/** The words code stopped the agent with ("a CAPTCHA is on the page"), or null when it did not stop at this call. */
export const stopTextOf = (c: Pick<LoggedCall, "output">): string | null => c.output.match(STOP_LINE)?.[1].trim() ?? null;

/** The reason behind a stop's words, the same rules as lib/agent/signup-rules.ts, for a live run before the outcome is saved. */
export function reasonOfStopText(text: string): PersonReason {
  if (/phone/i.test(text)) return "phone";
  if (/card|billing/i.test(text)) return "card";
  if (/upload|file/i.test(text)) return "file_upload";
  return "human_check";
}

const shortAddress = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").split(/[?#]/)[0].replace(/\/+$/, "");
const cut = (t: string) => (t.length > 80 ? `${t.slice(0, 79)}...` : t);
const TRIED: Record<string, string> = { click: "Tried to click", tick: "Tried to tick a box", choose: "Tried to choose an option", type: "Tried to type", go_to: "Tried to open a page", open_email_link: "Tried to open the email link", look: "Tried to look at the page" };

/** Code's note when a method starts or its time runs out, put before a call's own output: not part of what it returned. */
export const TIME_NOTE = /^(?:Method "[^"\n]*" starts now[.:]|TIME UP:)[^\n]*\n?/;

/** The first line of what a call returned, after code's time note. */
export const firstLine = (c: Pick<LoggedCall, "output">) => c.output.trim().replace(TIME_NOTE, "").trim().split("\n")[0].trim();

/**
 * A short label for one sign-up call, from the first line of what it returned, without the bracketed element numbers:
 * `Clicked [6] "Continue"` becomes `Clicked "Continue"`.
 */
export function signUpLabel(c: Pick<LoggedCall, "tool" | "output" | "input">): string {
  const line = firstLine(c);
  if (/^Failed\b/i.test(line)) return TRIED[c.tool] ?? "Tried an action";
  if (/^Refused\b/i.test(line)) return "Not done: the sign-up had stopped";
  if (c.tool === "look") {
    const at = c.output.match(/^Address:\s*(\S+)/m)?.[1];
    return at ? cut(`Looked at ${shortAddress(at)}`) : "Looked at the page";
  }
  if (c.tool === "check_inbox") return /no email/i.test(line) ? "Checked the inbox: no email yet" : "Checked the inbox";
  if (c.tool === "open_email_link") return "Opened the link in the email";
  if (/^Look id:/i.test(line)) {
    const at = c.output.match(/^Address:\s*(\S+)/m)?.[1];
    return at ? cut(`Opened ${shortAddress(at)}`) : "Opened a page";
  }
  const clean = line.replace(/\s*\[\d+\]\s*/g, " ").replace(/\s+/g, " ").trim();
  return cut(clean || "An action");
}

/** The call where code stopped the agent, if any. */
export const stopCallOf = <C extends Pick<LoggedCall, "output">>(calls: C[]): C | null => calls.find((c) => stopTextOf(c) !== null) ?? null;

/** The screenshot that shows how the sign-up ended: the stop call's, else the last one taken. */
export function signUpShot(s: Pick<SignUp, "calls">): string | null {
  const stop = stopCallOf(s.calls);
  if (stop?.screenshot) return stop.screenshot;
  return [...s.calls].reverse().find((c) => c.screenshot)?.screenshot ?? null;
}
