/**
 * The rules of the sign-up agent, decided by code. The agent cannot change them.
 *  - A bot check, CAPTCHA, phone field, card field or file upload (documents) closes the way the agent is on, and
 *    the page it is on; its other ways stay open (see "Ways" below).
 *  - It types only: the test name, the throwaway email, the password made by code, a code found in the throwaway
 *    inbox, or a short plain answer (for example a company name "Test"). Never anything about Aryan.
 *  - It never clicks a button that buys, upgrades or subscribes.
 */
import { PLAYERS, isPrimary, methodName, sameMethod } from "../guide/walkthrough";

/** A field or button on the page, as code reads it. */
export type Field = {
  /** Number the agent uses to point at it. */
  n: number;
  tag: string;
  type: string;
  label: string;
  autocomplete: string;
  name: string;
};

/** Why a person is needed, decided by code. Shown on the page as "Needs a person: ...". */
export const PERSON_REASONS = {
  human_check: "a human check (a CAPTCHA or bot check)",
  phone: "a phone number",
  card: "card or billing details",
  file_upload: "a document upload",
  site_blocked: "a normal browser (the site blocked our automated browser)",
} as const;
export type PersonReason = keyof typeof PERSON_REASONS;
export type Stop = { reason: PersonReason; text: string };

/** Why code stopped the sign-up, from what is on the page. Null when nothing on it is a reason to stop. */
export function stopReason(fields: Field[], frames: string[], text: string, botCheckVerdict: boolean, blockedVerdict = false): Stop | null {
  if (blockedVerdict) return { reason: "site_blocked", text: "the site shows a block page for automated browsers or for visitors from this country" };
  if (botCheckVerdict) return { reason: "human_check", text: "a bot check is on the page" };
  if (frames.some((f) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare|arkose|funcaptcha|captcha/i.test(f))) return { reason: "human_check", text: "a CAPTCHA is on the page" };
  if (/verify (?:that )?you(?:'re| are) (?:a )?human|are you (?:a )?(?:robot|human)\b|complete the captcha|confirm you(?:'re| are) human/i.test(text)) return { reason: "human_check", text: "the page asks to prove you are human" };
  for (const f of fields) {
    const words = `${f.label} ${f.name} ${f.autocomplete}`;
    const what = f.label || f.name;
    if (f.tag === "input" && f.type === "tel") return { reason: "phone", text: `the page asks for a phone number ("${what}")` };
    // A field that takes an email or a phone number (Discord's "Email or Phone Number") does not ask for a phone.
    if (/\bphone\b|mobile number|sms/i.test(words) && !/e-?mail/i.test(words) && f.tag !== "a" && f.tag !== "button") return { reason: "phone", text: `the page asks for a phone number ("${what}")` };
    if ((/^cc-/.test(f.autocomplete) || /card ?number|\bcvc\b|\bcvv\b|expiry|expiration date|billing address/i.test(words)) && f.tag !== "a" && f.tag !== "button")
      return { reason: "card", text: `the page asks for card or billing details ("${what}")` };
    if (f.tag === "input" && f.type === "file") return { reason: "file_upload", text: "the page asks to upload a file" };
  }
  return null;
}

/** Buttons the agent may never click: they spend money or start a paid plan. */
export const PAID_BUTTON = /\b(?:buy|purchase|upgrade|subscribe|pay(?: now)?|checkout|add payment|enter card)\b/i;

export const TEST_NAME = { full: "Test Developer", first: "Test", last: "Developer" };

/** The kinds of value the agent may type. Code supplies all but code_from_email and short_answer, which code checks. */
export const TYPE_KINDS = ["full_name", "first_name", "last_name", "email", "password", "code_from_email", "short_answer", "app_name", "redirect_uri", "website"] as const;
/** Values for registering an app: a test name, a placeholder website, and the redirect address the task gives. */
export const TEST_APP = { name: "OAuth setup guide test", website: "https://example.com" };
export type TypeKind = (typeof TYPE_KINDS)[number];

/**
 * The value to type, or why it is refused. `codes` are the codes code found in the throwaway inbox.
 * A short answer is for plain questions (company name, team size): at most 40 characters, no email address, no long
 * number, so nothing personal or payable can go in.
 */
export function valueFor(kind: TypeKind, text: string | undefined, a: { email: string; password: string; codes: string[]; redirectUri?: string }): { value: string } | { refused: string } {
  switch (kind) {
    case "full_name":
      return { value: TEST_NAME.full };
    case "first_name":
      return { value: TEST_NAME.first };
    case "last_name":
      return { value: TEST_NAME.last };
    case "email":
      return { value: a.email };
    case "password":
      return { value: a.password };
    case "code_from_email": {
      const t = (text ?? "").trim();
      return a.codes.includes(t) ? { value: t } : { refused: "That code is not in any email in the throwaway inbox." };
    }
    case "app_name":
      return { value: TEST_APP.name };
    case "website":
      return { value: TEST_APP.website };
    case "redirect_uri":
      return a.redirectUri ? { value: a.redirectUri } : { refused: "This task has no redirect address." };
    case "short_answer": {
      const t = (text ?? "").trim();
      if (!t || t.length > 40) return { refused: "A short answer must be 1 to 40 characters." };
      if (/@|\d{5,}/.test(t)) return { refused: "A short answer may not hold an email address or a long number." };
      return { value: t };
    }
  }
}

/** Links and codes in an email, found by code. A code is 4 to 8 digits, or 6 to 8 letters and digits with at least one digit, standing alone. */
export function readEmail(text: string, html: string): { links: string[]; codes: string[] } {
  const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  const bare = [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map((m) => m[0]);
  const links = [...new Set([...hrefs, ...bare])].filter((u) => /^https:\/\//i.test(u) && !/unsubscribe|privacy|terms|preferences|facebook|twitter|linkedin\.com\/company|instagram|youtube/i.test(u));
  const plain = `${text} ${html.replace(/<[^>]+>/g, " ")}`;
  const codes = [...new Set([...plain.matchAll(/(?<![\w#/.-])(\d{4,8}|(?=[A-Z0-9]*\d)[A-Z0-9]{6,8}|\d{3}[- ]\d{3})(?![\w/-]|\.\w)/g)].map((m) => m[1]))].filter((c) => !/^(19|20)\d\d$/.test(c));
  return { links: links.slice(0, 20), codes: codes.slice(0, 10) };
}

/** Is `url` on the same site as `start` (same last two parts of the host)? */
export function sameSite(url: string, start: string): boolean {
  const site = (u: string) => {
    try {
      return new URL(u).hostname.toLowerCase().split(".").slice(-2).join(".");
    } catch {
      return null;
    }
  };
  const a = site(url);
  return !!a && a === site(start);
}

/*
 * Ways (Aryan, 12 December 2026). The agent may try several ways to API access: the primary method (the usual sign-up and
 * app registration, with no route named) and other ways (a route named on its actions). A stop closes only the way it
 * happened on, and the page it happened on: one failure must not stop the other ways. Code refuses any further action
 * on a closed way, and any action on a blocked page except looking at it or leaving it. The agent never solves a
 * CAPTCHA: it cannot act on that page at all.
 */

/** The guide's steps checked without an account, a way of its own in the sign-up agent alone (older runs). */
export const STEPS_WAY = PLAYERS.browser;
/** The sign-up agent's word for that way. */
const STEPS_WORD = "steps";

/** The way an action names, kept when it is a short name (1 to 4 words), else null. The call's method is this name. */
export const routeOf = (r: unknown): string | null => (typeof r === "string" && r.trim() && r.trim().split(/\s+/).length <= 4 ? methodName(r) : null);

const wayKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Do two names mean the same way (sameMethod in lib/guide/walkthrough.ts). */
export const sameWay = sameMethod;

/**
 * The way a sign-up agent's action is on (the sign-up agent alone, not the walkthrough): the listed way its route
 * names (by that way's own name, so a name of more than 4 words still counts), else its own short name (routeOf),
 * else the primary method.
 */
export function wayOf(route: unknown, listed: string[]): string {
  if (typeof route !== "string" || !route.trim()) return PLAYERS.primary;
  if (wayKey(route) === STEPS_WORD || wayKey(route) === wayKey(STEPS_WAY)) return STEPS_WAY;
  if (isPrimary(route)) return PLAYERS.primary;
  const hit = listed.find((l) => wayKey(l) === wayKey(route)) ?? listed.find((l) => sameWay(l, route));
  return (hit ? methodName(hit) : routeOf(route)) ?? PLAYERS.primary;
}

/**
 * The method a walkthrough number names (Aryan, 14 December 2026): 1 is the primary method, 2 and on are the listed
 * alternate methods in order. Null for any other number: the agent tries only the methods it is given.
 */
export function wayOfNumber(n: unknown, listed: string[]): string | null {
  const k = typeof n === "number" ? n : Number(n);
  if (k === 1) return PLAYERS.primary;
  if (Number.isInteger(k) && k >= 2 && k <= listed.length + 1) return methodName(listed[k - 2]) ?? `Method ${k}`;
  return null;
}

/** The number of a walkthrough method: 1 for the primary method, 2 and on for the listed alternate methods. */
export function numberOfWay(way: string, listed: string[]): number | null {
  if (way === PLAYERS.primary) return 1;
  const i = listed.findIndex((l) => methodName(l) === way);
  return i >= 0 ? i + 2 : null;
}

/** The text the agent gets when an action names a method number that is not in the list. */
export const noSuchMethodText = (n: unknown, listed: string[]) => `Refused: there is no method ${String(n)}. The methods are numbered 1 to ${listed.length + 1}.`;

/** A page's address without its query and hash (and a last slash): code tells pages apart by it for stops. */
export function pageOf(u: string): string {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname.replace(/\/+$/, "")}`;
  } catch {
    return u.split(/[?#]/)[0].replace(/\/+$/, "");
  }
}

/** The ways code closed (way name to its first stop) and the pages where it found a stop. */
export type WayStops = { stops: Record<string, Stop>; blockedPages: Set<string> };
export const noWayStops = (): WayStops => ({ stops: {}, blockedPages: new Set() });

/** Record a stop on a way and a page. True when it is the way's first stop: the way closes now. */
export function recordStop(w: WayStops, way: string, pageUrl: string, stop: Stop): boolean {
  w.blockedPages.add(pageOf(pageUrl));
  if (w.stops[way]) return false;
  w.stops[way] = stop;
  return true;
}

/** Tools that only look, or only move between open tabs: a stop never refuses them. */
const LOOK_TOOLS = ["screenshot", "zoom", "read_page", "get_page_text", "check_inbox", "list_tabs", "wait", "switch_tab", "finish_method"];
/** Tools that leave the page for another address. read_doc and open_address also open their address in the browser, so a person watching sees it. */
const LEAVE_TOOLS = ["navigate", "open_email_link", "open_address", "read_doc"];
/** Tools that send code's request without using the browser's page: a blocked page never refuses them. */
export const FETCH_TOOLS = ["register_app"];
/** The walkthrough agent's tools beyond the sign-up agent's own. */
export const WALK_TOOLS = ["open_address", "read_doc", "register_app", "finish_method"];

/**
 * What the agent does after a stop. With other methods (the walkthrough, 13 December 2026): the next method; the job
 * says when to report, so this never invites it to stop. With none (the sign-up agent alone): its report.
 */
const whatNext = (otherWays: boolean) => (otherWays ? "Go on with the next method." : "Write your report.");

/**
 * How a method is named in what code tells the agent: by its number in the walkthrough ("method 2"), where the agent
 * names methods by number too; by its name in quotes for the sign-up agent alone.
 */
export const wayShown = (way: string, num: number | null) => (num !== null ? `method ${num}` : `the way "${way}"`);

/** The text the agent gets when code closes a method. `shown` is wayShown's answer. */
export const closedText = (shown: string, stop: Stop, otherWays: boolean) =>
  otherWays ? `STOPPED BY RULE: ${stop.text}. Code closed ${shown}. This method is finished. ${whatNext(otherWays)}` : `STOPPED BY RULE: ${stop.text}. ${shown.charAt(0).toUpperCase()}${shown.slice(1)} is closed. ${whatNext(otherWays)}`;

/**
 * Why code refuses an action because of an earlier stop, or null when it may go ahead. `target` is the address a
 * leaving tool goes to. Looking and switching tabs are always allowed; a closed way allows nothing else; a blocked page
 * allows only leaving it for a page that is not blocked.
 */
export function stopRefusal(a: { tool: string; way: string; /** wayShown's answer; the way's name in quotes when missing. */ shown?: string; pageUrl: string; target?: string }, w: WayStops, otherWays: boolean): string | null {
  if (LOOK_TOOLS.includes(a.tool)) return null;
  const closed = w.stops[a.way];
  if (closed) return `Refused: ${a.shown ?? `the way "${a.way}"`} is closed (${closed.text}). ${whatNext(otherWays)}`;
  if (FETCH_TOOLS.includes(a.tool)) return null;
  if (LEAVE_TOOLS.includes(a.tool)) return a.target && w.blockedPages.has(pageOf(a.target)) ? `Refused: a person is needed on that page. ${whatNext(otherWays)}` : null;
  if (w.blockedPages.has(pageOf(a.pageUrl))) return "Refused: a person is needed on this page. You may only look at it or leave it (navigate to another address, open an email link, or switch tabs).";
  return null;
}

/** A listed way the agent never acted on, and why, decided by code. */
export type NotTried = { name: string; reason: string };

/** Why the agent did not get to a way, from how the run ended. */
export function notTriedReason(e: { appCreated: boolean; timedOut: boolean; subtype: string | null }): string {
  if (e.appCreated) return "the app was registered another way";
  if (e.timedOut) return "the time ran out";
  if (e.subtype === "error_max_budget_usd") return "the spending limit ran out";
  if (e.subtype === "error_max_turns") return "the agent used all its steps";
  if (e.subtype !== "success") return "the run ended early";
  // The run ended normally and the agent's report does not mention the way: code knows no more than that.
  return "our agent's report does not mention it";
}

/** The listed ways no call was on (by the call's method), each with the reason. Each way once, by its own name. */
export function waysNotTried(listed: string[], calls: { method?: string }[], reason: string): NotTried[] {
  const tried = new Set(calls.flatMap((c) => (c.method ? [wayKey(c.method)] : [])));
  const out: NotTried[] = [];
  for (const l of listed) {
    const name = methodName(l);
    if (name && !tried.has(wayKey(name)) && !out.some((o) => wayKey(o.name) === wayKey(name))) out.push({ name, reason });
  }
  return out;
}

/*
 * Time (Aryan, 12 December 2026): the one walkthrough agent tries its methods one after another, and code gives each a
 * fair share of the time. When a method starts, its share is the time left, weighted: the primary method counts three
 * times (it signs up and registers the app), every other method once, shared with the methods not started yet. Time
 * spent before an action counts for that action's method. When a method has used its share, code closes it: its
 * further actions are refused and the agent goes on with the next method. Time a method does not use goes to the
 * methods after it.
 */

/** How much one method counts when the time is shared. */
export const wayWeight = (way: string) => (way === PLAYERS.primary ? 3 : 1);

/** A method's share of the time left, when it starts: its weight over its own and those of the methods not started yet. */
export function timeShare(way: string, leftMs: number, notStarted: string[]): number {
  const all = [way, ...notStarted.filter((w) => w !== way)];
  const total = all.reduce((a, w) => a + wayWeight(w), 0);
  return Math.max(0, Math.floor((leftMs * wayWeight(way)) / total));
}

/** The time each method was given and has used, and the methods whose time ran out, in order. */
export type WayClock = { plan: string[]; shares: Record<string, number>; used: Record<string, number>; last: number; timeUp: string[] };
export const newClock = (plan: string[], now: number): WayClock => ({ plan, shares: {}, used: {}, last: now, timeUp: [] });

/**
 * Count the time up to `now` for the method of this action. Returns the share given when the method starts now, and
 * whether its time is up (true only once: the moment code closes it).
 */
export function tickClock(c: WayClock, way: string, now: number, deadline: number): { started: number | null; upNow: boolean } {
  let started: number | null = null;
  if (!(way in c.shares)) {
    if (!c.plan.includes(way)) c.plan.push(way);
    started = timeShare(way, deadline - now, c.plan.filter((w) => !(w in c.shares)));
    c.shares[way] = started;
    c.used[way] = 0;
  }
  c.used[way] += Math.max(0, now - c.last);
  c.last = now;
  const upNow = !c.timeUp.includes(way) && c.used[way] >= c.shares[way];
  if (upNow) c.timeUp.push(way);
  return { started, upNow };
}

/** The text the agent gets when a method's time is up, and when it acts on such a method again. */
export const timeUpText = (way: string) => `TIME UP: code closed the method "${way}" because its time is used up. This method is finished. Go on with the next method.`;
