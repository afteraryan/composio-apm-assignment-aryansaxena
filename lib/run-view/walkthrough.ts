/**
 * The walkthrough agent on the run page: run events (kind "walkthrough") in, players out.
 *
 * A player is one method the agent tried (playerOf in lib/guide/walkthrough.ts): one frame per tool call, in time
 * order. While the walkthrough runs only calls are known, so a frame is labelled by its address and tagged by code's
 * verdict. Once the "done" event (or the guide's saved walkthrough) is there, each frame is attached to the guide's
 * steps and tries that cite it as proof. Frames only ever carry neutral tags ("opened", "sign-in page", "needs a
 * person"): how a whole method ended is said once, by its status chip, from methodStatuses(guide).
 *
 * Pure, like model.ts: the same events always give the same view. Where the viewer is in a player (which frame, and
 * whether it follows the newest) is kept by the small position functions at the end, also pure.
 */
import type { GuideStep, RunEvent } from "../guide/schema";
import { displayOrder } from "../guide/session-code";
import { PLAYERS, isPrimary, methodTitle, playerOf, primaryName, accountMarkHolds, sameMethod, upgradeAccountMarks, upgradeMethodNames, wasTried, type Line, type LoggedCall, type MethodStatus, type Player, type Walkthrough, type WalkthroughEventData } from "../guide/walkthrough";
import { REACHED_SHORT, callSummary as shownOutput } from "../../components/ProofWalkthrough";
import { SIGN_UP_TAG, TIME_NOTE, firstLine, signUpLabel, stopTextOf } from "../guide/signup-view";
import { host, sec, type Activity, type AgentView, type PhaseView } from "./model";

/** The guide's steps as the walkthrough needs them: titles for labels, addresses for the agent-verified rule. */
export type StepInfo = Pick<GuideStep, "title" | "url" | "stage" | "sessionCode">;

export type WalkFrame = {
  /** The call id, for example "t4". */
  id: string;
  /** 1, 2, 3 ... within its player. */
  n: number;
  player: Player;
  /** The event that brought the call; 0 for a saved walkthrough. */
  seq: number;
  /**
   * The step it belongs to ("Step 4: ..."), else the page's short address. Empty for a create-by-code frame: the
   * method's title already says what it is, so it shows only its tag.
   */
  label: string;
  /** A neutral word ("opened", "stopped: sign-in page", "needs a person"), or empty. A create-by-code frame has none. */
  tag: string;
  /** One plain line saying what happened. */
  text: string;
  /** Other steps and tries that cite the same call. */
  also: string[];
  /** Screenshot file name, for example "t4.jpg". */
  shot: string | null;
  /**
   * The caption under the screenshot, on one line: what the agent did ("Clicked \"Try it free\"", "Opened
   * airtable.com/create/oauth", "After: clicked ..."). Empty for a create-by-code frame.
   */
  action: string;
  /**
   * One muted line under the caption: what the page showed or said. Sign-up calls: "The page says: ..." (or where code
   * stopped the agent); browser calls: the first sentence of their line's whatHappened, once known. Else empty.
   */
  note: string;
  /** A key moment code marked on this call (call.key, for example "Email verified"), on its last picture; else null. */
  key: string | null;
  /** What the call returned, with client IDs hidden, for calls without a screenshot. */
  output: string | null;
  /**
   * A call without a screenshot, as one plain line for the short list under the screenshots: what was fetched or sent,
   * and the result in a few words. Null for a call with a screenshot.
   */
  line: CallLine | null;
  /** True for our code's registration request (register_app, or code's own create-by-code request). */
  byCode: boolean;
  url: string | null;
};

/** A call without a screenshot in a few words: "Read developers.miro.com/docs/x" and "HTTP 200, \"Create a team\"". */
export type CallLine = { what: string; result: string };

/**
 * `status`: the method's one status from methodStatuses(guide), null until the walkthrough is done and the page knows
 * the statuses, and for a method not in the list. `popSeq`: the event that finished the walkthrough, so the page can
 * pop a "worked" chip once when it arrives live.
 */
export type WalkPlayer = {
  id: Player;
  title: string;
  about: string;
  frames: WalkFrame[];
  status: MethodStatus | null;
  popSeq: number | null;
  /**
   * waiting: a method code always runs that has not started yet (a live walkthrough shows all three from the start).
   * working: the method the agent is on now. finished: it has started and is not the one being worked on.
   */
  phase: "waiting" | "working" | "finished";
  /** The video area of a browser method, or null when there is none (create by code, and runs without live or video data). */
  media: WalkMedia | null;
  /** True for the method the agent was on when the run failed. */
  stopped: boolean;
};

/**
 * The video area of one browser method.
 *  - live: the method's browser streams now; `url` serves MJPEG for an <img>; `since` is the run time (seconds) it started.
 *  - making: the stream ended and the video is being made; `since` is the run time (seconds) the stream ended.
 *  - video: the method's mp4: `url` from the live event, else `file` from the saved guide (served next to the screenshots).
 *    `seq` is the event that brought it, 0 when saved, so the page can play it once when it arrives live.
 *  - failed: no video could be made; `shot` is the method's last screenshot, if any.
 *  - stopped: the run failed while this method was worked on; `shot` is its last screenshot.
 */
export type WalkMedia =
  | { kind: "live"; url: string; since: number }
  | { kind: "making"; since: number }
  | { kind: "video"; url: string | null; file: string | null; durationMs: number | null; seq: number }
  /**
   * A replay of a method still running: its finished recording stands in for the live picture, played in step with the
   * replay's clock from `since` (the run time it started), with no controls, as a real run shows the live browser.
   */
  | { kind: "replay"; file: string; since: number }
  /**
   * A method the agent has moved on from while the walkthrough still runs: its live picture is over and its video is
   * made when the walkthrough ends. Its last screenshot stays in the video area, so the area never just disappears
   * (Aryan, 13 December 2026).
   */
  | { kind: "later"; shot: string | null }
  /**
   * A method that showed the live browser but kept no screenshot (it only opened pages to read them or sent requests):
   * no video will be made for it, so its area says so instead of waiting for one (Atlassian's MCP method, 13 December 2026).
   */
  | { kind: "novideo" }
  | { kind: "failed"; shot: string | null }
  | { kind: "stopped"; shot: string };

export type WalkView = {
  /** "live": built from this run's events. "saved": from the guide's saved walkthrough (an older run). */
  source: "live" | "saved";
  /** "wait": the run will have a walkthrough, and it has not started yet. */
  state: "wait" | "live" | "done" | "failed";
  /** True once the lines are known and frames are attached to them. */
  attached: boolean;
  players: WalkPlayer[];
  /** Seconds since the run started, or 0 and the duration for a saved walkthrough. */
  start: number;
  end: number | null;
  /** Why the run failed, in one line, when the walkthrough stopped with it and the page knows; else null. */
  reason: string | null;
  /** The drawer row, shaped like the other agents' rows. */
  agent: AgentView;
  /** The agent's own summary of the whole walkthrough, once it is done; else null. */
  summary: string | null;
};

/** typical: seconds, the mean of three full runs on 12 December 2026 (pipedrive 205, typeform 311, miro 262; see TYPICAL in model.ts). */
export const WALK_PHASE = { id: "walkthrough", name: "Walk through", typical: 259 } as const;

/** Short names of the players; PLAYERS (lib/guide/walkthrough.ts) says what each one does. */

// ---------------------------------------------------------------------------
// Reducer: events in, calls out.

type WalkCall = { call: LoggedCall; player: Player; seq: number; t: number; message: string | null };
/** What the events said of one method's browser stream and video. */
export type MediaEvents = { live: { url: string; seq: number; t: number } | null; ended: boolean; endT: number | null; video: { url: string; durationMs: number | null; seq: number } | null; failed: boolean };
export type WalkState = {
  calls: WalkCall[];
  done: { walkthrough: Walkthrough; seq: number; t: number } | null;
  first: { seq: number; t: number } | null;
  /** By method name ("primary", "Browser" in older runs, or an alternate method's name). */
  media: Record<string, MediaEvents>;
};
export const EMPTY_WALK: WalkState = { calls: [], done: null, first: null, media: {} };

/**
 * The stream and video events (agreed with the server, 12 December 2026):
 *  { type: "live", method, url }, { type: "live_end", method }, { type: "video", method, url, durationMs, bytes },
 *  { type: "video_failed", method }. `method` is the playerOf name.
 * The one walkthrough agent sends "live" each time it moves to a new method, on the same address, and no "live_end"
 * when it switches: one recording is cut into one video per method at the end. So only the method with the newest
 * "live" event shows the stream; an earlier one is not ended until its own "live_end" or "video" event.
 */
type MediaEventData =
  | { type: "live"; method: string; url: string }
  | { type: "live_end"; method: string }
  | { type: "video"; method: string; url: string; durationMs?: number; bytes?: number }
  | { type: "video_failed"; method: string };
const MEDIA_TYPES = ["live", "live_end", "video", "video_failed"];
/** Only our own addresses are used as a picture or video source. */
const OUR_URL = /^\/api\/walkthrough(?:-live)?\/[^/?#]+(?:\/[^/?#]+)?(?:\?[^#]*)?$/;
/** The video files a guide's walkthrough folder may hold (the same rule as the file route). */
export const VIDEO_FILE = /^video-[a-z0-9-]+\.mp4$/;
const NO_MEDIA: MediaEvents = { live: null, ended: false, endT: null, video: null, failed: false };

function reduceMedia(s: WalkState, e: RunEvent, d: MediaEventData): WalkState {
  // Older runs logged the primary method as "Sign up": read it in today's words.
  const method = typeof d.method === "string" ? primaryName(d.method.trim()) : "";
  if (!method) return s;
  const m = s.media[method] ?? NO_MEDIA;
  let next: MediaEvents;
  if (d.type === "live") {
    if (typeof d.url !== "string" || !OUR_URL.test(d.url)) return s;
    next = { ...m, live: { url: d.url, seq: e.seq, t: sec(e) }, ended: false, endT: null };
  } else if (d.type === "live_end") next = { ...m, ended: true, endT: m.endT ?? sec(e) };
  else if (d.type === "video") {
    if (typeof d.url !== "string" || !OUR_URL.test(d.url)) return s;
    next = { ...m, ended: true, video: { url: d.url, durationMs: typeof d.durationMs === "number" ? d.durationMs : null, seq: e.seq }, failed: false };
  } else next = { ...m, ended: true, failed: !m.video };
  return { ...s, first: s.first ?? { seq: e.seq, t: sec(e) }, media: { ...s.media, [method]: next } };
}

/** guide.walkthrough.videos, read with care: the field may not be in the schema yet. */
export function savedVideos(v: unknown): { method: string; file: string; durationMs: number | null }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = x as { method?: unknown; file?: unknown; durationMs?: unknown } | null;
    if (!o || typeof o.method !== "string" || typeof o.file !== "string" || !VIDEO_FILE.test(o.file)) return [];
    // Older guides listed the primary method's video under "Sign up": read it in today's words, as the events are.
    return [{ method: primaryName(o.method.trim()), file: o.file, durationMs: typeof o.durationMs === "number" ? o.durationMs : null }];
  });
}

/** Adds one run event. Events of other kinds leave the state as it is; a call seen twice (by id) is replaced. */
export function reduceWalk(s: WalkState, e: RunEvent): WalkState {
  if (e.kind !== "walkthrough") return s;
  const d = e.data as WalkthroughEventData | MediaEventData | undefined;
  if (d && MEDIA_TYPES.includes(d.type)) return reduceMedia(s, e, d as MediaEventData);
  if (!d || (d.type !== "call" && d.type !== "done")) return s;
  const first = s.first ?? { seq: e.seq, t: sec(e) };
  if (d.type === "done") {
    if (!d.walkthrough) return s;
    upgradeMethodNames(d.walkthrough);
    upgradeAccountMarks(d.walkthrough);
    return { ...s, first, done: { walkthrough: d.walkthrough, seq: e.seq, t: sec(e) } };
  }
  if (!d.call?.id) return s;
  // Runs logged before methods had names carry the old keys, and older runs called the primary method "Sign up": read
  // them as today's names.
  const legacy: Record<string, string> = { create_by_code: PLAYERS.create_by_code, browser: PLAYERS.browser, sign_up: PLAYERS.primary };
  const named = d.player ? (legacy[d.player] ?? primaryName(d.player)) : playerOf(d.call);
  // An "Account created" mark that fails today's rule (accountMarkHolds) is not shown, the same as on the guide page.
  const call = d.call.key === "Account created" && !accountMarkHolds(d.call) ? { ...d.call, key: undefined } : d.call;
  const c: WalkCall = { call, player: named, seq: e.seq, t: sec(e), message: e.message || null };
  return { ...s, first, calls: [...s.calls.filter((x) => x.call.id !== d.call.id), c] };
}

/** The walkthrough of this run's "done" event, or null before it. */
export const doneWalkthrough = (events: RunEvent[]): Walkthrough | null => [...events].sort((a, b) => a.seq - b.seq).reduce(reduceWalk, EMPTY_WALK).done?.walkthrough ?? null;

// ---------------------------------------------------------------------------
// Words

const urlOf = (c: LoggedCall) => (typeof c.input.url === "string" ? c.input.url : null);
/** A page's short address: host and path, without "https://", "www.", the query or the fragment. */
export const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").split(/[?#]/)[0].replace(/\/+$/, "");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const VERDICT: Record<string, string> = { opened: "opened", sign_in: "sign-in page", bot_check: "bot check", failed: "failed to open", unclear: "unclear" };
const CREATED: Record<string, string> = { allowed: "app created", refused: "refused", not_offered: "not offered", no_clear_answer: "no clear answer", not_checked: "not sent" };

/** The tag code alone can give a call, before the agent's report is in. */
function callTag(c: LoggedCall): string {
  if (c.tool === "create_by_code_result") return CREATED[c.output.match(/"result"\s*:\s*"(\w+)"/)?.[1] ?? ""] ?? "answered";
  if (c.verdict) return VERDICT[c.verdict] ?? c.verdict.replace(/_/g, " ");
  const status = Number(c.output.match(/HTTP status:\s*(\d{3})/)?.[1]);
  if (status) return status < 400 ? "opened" : `answered ${status}`;
  return "opened";
}

/** The label code alone can give a call: its address, else the first line it returned ("Screenshot of ..."). A create-by-code frame has none. */
function callLabel(c: LoggedCall): string {
  if (isRegistration(c)) return "";
  const u = urlOf(c);
  if (u) return shortUrl(u);
  const said = firstLine(c).replace(/https?:\/\/(www\.)?/g, "").replace(/\/+$/, "");
  return said && said.length <= 80 ? said : c.tool.replace(/_/g, " ");
}

/** A sign-up call as a frame: a short label from what it returned, a tag and one line only where code stopped it. */
function signUpFrame(c: LoggedCall): { label: string; tag: string; text: string; output: string | null } {
  const stop = stopTextOf(c);
  const line = firstLine(c);
  return {
    label: signUpLabel(c),
    tag: stop ? SIGN_UP_TAG.needs_person : "",
    text: stop ? `A person is needed here: ${stop}.` : pageMessages(c),
    output: c.screenshot ? null : line || "Nothing came back.",
  };
}

/** What the page itself said after a call (alerts and field errors), as one line; empty when it said nothing. */
export function pageMessages(c: LoggedCall): string {
  const m = c.output.match(/^Messages on the page:[ \t]*(.+)$/m)?.[1]?.trim();
  return m && m.toLowerCase() !== "none" ? `The page says: ${m}` : "";
}

/** The first sentence of a line. */
export const firstSentence = (t: string) => t.trim().split(/(?<=[.!?])\s+/)[0] ?? "";

/** A key moment code marked on a call (call.key), read with care: the field may not be in the schema yet. */
export const keyOf = (c: LoggedCall): string | null => {
  const k = (c as { key?: unknown }).key;
  return typeof k === "string" && k.trim() ? k.trim() : null;
};

/** One plain line for a call, when no event message or line says it better. */
function callText(c: LoggedCall): string {
  if (c.tool === "create_by_code_result") return `Our code asked the provider to create an app, with no account: ${callTag(c)}.`;
  const u = urlOf(c);
  return `Opened ${u ?? "a page"}: ${callTag(c)}.`;
}

/** Actions that do no work in the browser: fetches, reads and code's registration request. */
const FETCHES = ["open_address", "read_doc", "register_app", "create_by_code_result", "check_inbox", "finish_method", "new_route"];
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const cutTo = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}...` : t);
const bare = (u: string) => u.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
const isRegistration = (c: LoggedCall) => c.tool === "create_by_code_result" || c.tool === "register_app";

/** What code's registration request asked and how it went, from either the agent's register_app or code's own record. */
function registrationLine(c: LoggedCall, raw: string): CallLine {
  let address = typeof c.input.address === "string" ? c.input.address : typeof c.input.endpoint === "string" ? c.input.endpoint : null;
  let result = raw.match(/Result:\s*(\w+)/)?.[1] ?? null;
  let status = raw.match(/HTTP status:?\s*(\d{3})/i)?.[1] ?? null;
  let mcp = /MCP server only/i.test(raw);
  if (c.tool === "create_by_code_result") {
    try {
      const r = JSON.parse(raw) as { endpoint?: string | null; status?: number | null; result?: string; mcpOnly?: boolean };
      address = r.endpoint ?? address;
      result = r.result ?? result;
      status = r.status ? String(r.status) : status;
      mcp = !!r.mcpOnly;
    } catch {
      // Not JSON: read as text above.
    }
  }
  const said = result ? (CREATED[result] ?? result.replace(/_/g, " ")) : cutTo(raw.split("\n")[0] ?? "", 80) || "no answer";
  return {
    what: address ? `Asked our code to register an app at ${shortUrl(address)}` : "Asked our code to register an app",
    result: `${said}${mcp ? " for the MCP server only" : ""}${status ? ` (HTTP ${status})` : ""}`,
  };
}

/**
 * A call without a screenshot as one plain line: what was fetched or sent, and the result in a few words (the HTTP
 * status, where it ended when that differs, the page title). Never the raw answer, and client IDs are never shown.
 */
export function callLine(c: LoggedCall): CallLine {
  const raw = c.output.replace(TIME_NOTE, "").trim();
  if (isRegistration(c)) return registrationLine(c, raw);
  const field = (k: string) => raw.match(new RegExp(`^${k}:[ \\t]*(.+)$`, "m"))?.[1].trim() || null;
  const url = urlOf(c) ?? field("Asked for");
  if (url) {
    const ended = field("Ended at");
    const status = field("HTTP status");
    const type = field("Content type")?.split(";")[0].trim() ?? null;
    const title = field("Title") ?? raw.match(/^#\s+(.+)$/m)?.[1].trim() ?? raw.match(/<title[^>]*>([^<]+)</i)?.[1].trim() ?? null;
    const verdict = c.verdict && c.verdict !== "opened" ? (VERDICT[c.verdict] ?? c.verdict.replace(/_/g, " ")) : null;
    const parts = [
      status && `HTTP ${status}`,
      ended && bare(ended) !== bare(url) && `ended at ${shortUrl(ended)}`,
      verdict,
      title ? `"${cutTo(title, 60)}"` : type?.includes("json") ? "a JSON answer" : null,
    ].filter((x): x is string => !!x);
    return { what: `${c.tool === "read_doc" ? "Read" : "Opened"} ${shortUrl(url)}`, result: hide(parts.join(", ") || cutTo(raw.split("\n")[0] ?? "", 80) || "nothing came back") };
  }
  if (c.tool === "read_page") {
    const n = raw.match(/^ref_\d+/gm)?.length ?? 0;
    return { what: "Read the page's text", result: n ? `${n} elements on the page` : cutTo(raw.split("\n")[0] ?? "", 80) || "nothing came back" };
  }
  const first = raw.split("\n")[0]?.trim() ?? "";
  if (c.tool === "check_inbox") return { what: "Checked the inbox", result: hide(cutTo(first, 80)) || "nothing came back" };
  // A look that kept no picture: the page had not changed since the last one shown.
  if (c.tool === "screenshot") return { what: "Looked at the page again", result: "no change since the last screenshot" };
  if (c.tool === "get_page_text") return { what: "Read the page's text", result: cutTo(first, 80) || "nothing came back" };
  if (c.tool === "wait") return { what: "Waited for the page", result: cutTo(first, 80) || "done" };
  return { what: c.tool.replace(/_/g, " "), result: hide(cutTo(first, 80)) || "nothing came back" };
}
/** Client IDs are never shown. */
const hide = (t: string) => t.replace(/(\bclient_?id\b"?\s*[:=]\s*)("[^"]*"|[^\s,&}"]+)/gi, "$1(hidden)");

// ---------------------------------------------------------------------------
// View

/** label: a step's "Step N: title"; null for a try, whose frames are labelled by their own address. */
type LineRef = { line: Line; label: string | null; tried: boolean; firstProof: boolean };

/** The steps and tries of a finished walkthrough, each with its label. */
function linesOf(w: Walkthrough, steps: StepInfo[] | null): LineRef[] {
  const shown = steps ? displayOrder(steps) : null;
  const out: LineRef[] = [];
  for (const s of [...w.steps].sort((a, b) => a.number - b.number)) {
    const step = steps?.[s.number - 1];
    const at = step && shown ? shown.indexOf(step) + 1 : s.number;
    out.push({ line: s, label: `Step ${at}: ${step?.title ?? s.title}`, tried: wasTried(s.reached), firstProof: false });
  }
  for (const t of w.tries) out.push({ line: t, label: null, tried: wasTried(t.reached), firstProof: false });
  return out;
}

/**
 * The line a call belongs to first: a line that was tried before one that was not, and among those a line whose first
 * proof is this call (the call it is mainly about), then steps before tries.
 */
function primaryOf(refs: LineRef[]): LineRef | null {
  const rank = (r: LineRef) => (r.tried ? 0 : 2) + (r.firstProof ? 0 : 1);
  return [...refs].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export type WalkOptions = {
  /** The guide's saved walkthrough, used when the run's events have none. */
  saved?: Walkthrough | null;
  /** The guide's steps, for step labels and the agent-verified rule. Without them, the report's own step titles are used. */
  steps?: StepInfo[] | null;
  /** How the run itself ended, if it has: a walkthrough not done by then is shown as stopped. */
  runEnded?: "done" | "error" | null;
  /** How many steps agentVerifiedSteps(guide) returns, once the guide is known. */
  verifiedCount?: number | null;
  /** methodStatuses(guide), once the guide is known: each method's one status, shown once the walkthrough is done. */
  statuses?: MethodStatus[] | null;
  /** True when the run will have a walkthrough: before its first event the row waits, like the writer and checker. */
  expected?: boolean;
  /** guide.walkthrough.videos, once the guide is known (unknown-typed: the field may not be in the schema yet). */
  videos?: unknown;
  /** The message of the run's error event, if it has one. deriveWalkView reads it from the events when not given. */
  runError?: string | null;
  /**
   * guide.registration.method, once the guide is known: the method the agent asked our code to register an app for.
   * When it names a method that has its own card, code's request and result show on that card and there is no
   * separate "Create by code" card. Until the guide is known, the method named on the register_app call is used.
   */
  codeMethod?: string | null;
  /**
   * The methods the guide plans before the agent starts (Aryan, 13 December 2026): its own steps (the primary method),
   * then its alternate methods, by name. While the walkthrough runs, each one not started yet shows as a waiting card in
   * this order.
   */
  planned?: string[] | null;
};


/**
 * The method each call shows under. Code's registration request (register_app) belongs to the method the agent asked
 * it for, like any other action of that method (Aryan, 13 December 2026): from 13 December 2026 each action names its
 * method by number, and the request goes on the card of that number's other actions (1 is the primary method). Older
 * calls name the method by words: "main" (or none) is the primary method, the guide's steps check is "Browser",
 * another name is that method's card. Only code's own request, sent before the agent with no method, keeps the
 * separate "Create by code" card. A saved guide's registration.method, once known, settles which method it was.
 */
function placeCode(calls: WalkCall[], codeMethod: string | null | undefined): (c: WalkCall) => Player {
  const others = [...new Set(calls.filter((c) => c.player !== PLAYERS.create_by_code).map((c) => c.player))];
  const byNumber = new Map<number, Player>();
  for (const c of calls) {
    const n = numberOf(c.call);
    if (n !== null && c.player !== PLAYERS.create_by_code && !byNumber.has(n)) byNumber.set(n, c.player);
  }
  return (c) => {
    if (c.player !== PLAYERS.create_by_code) return c.player;
    if (c.call.tool !== "register_app") return c.player;
    const n = numberOf(c.call);
    // The request may be its method's first action: then the name code gave the call says which card it is.
    if (n !== null) return byNumber.get(n) ?? (n === 1 ? PLAYERS.primary : typeof c.call.method === "string" && c.call.method.trim() ? c.call.method.trim() : c.player);
    const fromCall = typeof c.call.method === "string" ? c.call.method : typeof c.call.input.method === "string" ? c.call.input.method : null;
    const named = codeMethod ?? fromCall;
    if (!named?.trim() || isPrimary(named)) return PLAYERS.primary;
    if (sameMethod(named, PLAYERS.browser) || /^steps$/i.test(named.trim())) return others.includes(PLAYERS.browser) ? PLAYERS.browser : PLAYERS.primary;
    const k = named.trim().toLowerCase();
    return others.find((o) => o.toLowerCase() === k) ?? others.find((o) => o !== PLAYERS.primary && o !== PLAYERS.browser && sameMethod(o, named)) ?? c.player;
  };
}

/** The method number an action names (13 December 2026 on), or null for older calls that name it by words. */
export const numberOf = (c: Pick<LoggedCall, "input">): number | null => (typeof c.input.method === "number" && Number.isInteger(c.input.method) && c.input.method > 0 ? c.input.method : null);

/**
 * The control names the agent saw, by ref, from the newest read_page before each call: a click on ref_12 is then
 * captioned with the words on that control ("Sign up with email") instead of only "Clicked".
 */
function controlNames(calls: LoggedCall[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let now = new Map<string, string>();
  for (const c of calls) {
    out.set(c.id, now);
    if (c.tool === "read_page") {
      now = new Map(now);
      for (const m of c.output.matchAll(/^(ref_\d+)\b[^"\n]*"([^"\n]{1,60})"/gm)) now.set(m[1], m[2]);
    }
  }
  return out;
}

/**
 * One plain caption for an action: what the agent did, in words a reader understands without the screenshot
 * ("Clicked \"Sign up with email\"", "Typed the password", "Looked at admin.typeform.com/signup"). It replaces only
 * the bare words the browser tools return ("Clicked.", "Typed.", "Screenshot of https://..."), never a caption that
 * already says more (Aryan, 13 December 2026). Null when it has nothing better than the caller's own caption.
 */
export function actionCaption(c: LoggedCall, names: Map<string, string> | undefined): string | null {
  const out = firstLine(c);
  const bare = /^(?:Clicked|Typed|Pressed|Scrolled|Filled|Set|Done)\.?$/i.test(out) || /^Screenshot of /i.test(out) || /^Navigated to /i.test(out) || out === "";
  if (!bare) return null;
  const target = (c.input.target ?? null) as { ref?: unknown } | null;
  const ref = typeof c.input.ref === "string" ? c.input.ref : target && typeof target.ref === "string" ? target.ref : null;
  const control = ref ? names?.get(ref) : undefined;
  const typed = String(c.input.text ?? c.input.value ?? "");
  const shown = (u: string) => shortUrl(u.replace(/\[hidden\]/g, "…"));
  switch (c.tool) {
    case "left_click":
    case "double_click":
      return control ? `Clicked "${control}"` : "Clicked on the page";
    case "type":
      return /PASSWORD/i.test(typed) ? "Typed the password" : /EMAIL/i.test(typed) ? "Typed the email address" : typed && !typed.includes("[hidden]") ? `Typed "${cutTo(typed, 40)}"` : "Typed a value (hidden here)";
    case "form_input":
      return control ? `Filled in "${control}"` : "Filled in a field";
    case "key":
      return `Pressed ${String(c.input.text ?? "a key")}`;
    case "scroll":
    case "scroll_to":
      return "Scrolled the page";
    case "screenshot": {
      const at = out.match(/^Screenshot of (\S+)/)?.[1];
      return at ? `Looked at ${shown(at)}` : "Looked at the page";
    }
    case "navigate": {
      const at = out.match(/^Navigated to (\S+)/)?.[1] ?? (typeof c.input.url === "string" ? c.input.url : null);
      return at ? `Opened ${shown(at)}` : "Opened a page";
    }
    case "wait":
      return "Waited for the page";
  }
  return null;
}

/** The walkthrough row of the run page, or null when the run has none (old runs look as before). */
export function deriveWalkView(events: RunEvent[], opts: WalkOptions = {}): WalkView | null {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const state = sorted.reduce(reduceWalk, EMPTY_WALK);
  const runError = opts.runError !== undefined ? opts.runError : ([...sorted].reverse().find((e) => e.kind === "error")?.message ?? null);
  return walkView(state, { ...opts, runError });
}

/** The run's error as one short line for the method it stopped, or null when there is nothing useful to say. */
export function stopReason(message: string | null | undefined): string | null {
  const m = message?.trim();
  if (!m || m === "No run with this id.") return null;
  if (/interrupted before it finished/.test(m)) return "The server stopped before the run finished.";
  return m.replace(/^The run failed:\s*/, "") || null;
}

export function walkView(s: WalkState, opts: WalkOptions = {}): WalkView | null {
  const live = s.calls.length > 0 || !!s.done || Object.keys(s.media).length > 0;
  const saved = !live ? (opts.saved ?? null) : null;
  if (!live && !saved) return opts.expected && opts.runEnded !== "done" ? waitView(opts.runEnded === "error") : null;
  const w = s.done?.walkthrough ?? saved;
  const steps = opts.steps ?? null;

  // Calls: the finished walkthrough's list is complete; events add when each one arrived and the line said live.
  const byId = new Map(s.calls.map((c) => [c.call.id, c]));
  // The sign-up calls are saved apart from the walkthrough's own, but come through the same events.
  const calls: WalkCall[] = w
    ? [...(w.signUp?.calls ?? []), ...w.calls].map((call) => byId.get(call.id) ? { ...byId.get(call.id)!, call } : { call, player: playerOf(call), seq: s.done?.seq ?? 0, t: s.done?.t ?? 0, message: null })
    : s.calls;
  // The agent announcing a new route (tool new_route) is not a frame: the route shows as its own method card. Nor is its
  // finish_method (13 December 2026 on): it ends the method's card instead.
  const finishCalls = calls.filter((c) => c.call.tool === "finish_method");
  const sortedCalls = calls.filter((c) => c.call.tool !== "new_route" && c.call.tool !== "finish_method").sort((a, b) => a.call.at.localeCompare(b.call.at) || a.seq - b.seq);
  const names = controlNames(sortedCalls.map((c) => c.call));
  // Code's registration request goes on the method the agent asked for it, when that method has its own card.
  const place = placeCode(sortedCalls, opts.codeMethod);
  const ordered = sortedCalls.map((c) => ({ ...c, player: place(c) }));

  const refs = w ? linesOf(w, steps) : [];
  // The last action of each method, by call id: the one that keeps its "after" picture.
  // The methods the agent said it finished, by number and by card: their last action's "after" picture is final.
  const finishedNums = new Set(finishCalls.map((c) => numberOf(c.call)).filter((n): n is number => n !== null));
  const finishedCards = new Set(finishCalls.map((c) => c.player));
  const methodDone = (c: WalkCall) => !!w || !!opts.runEnded || (numberOf(c.call) !== null ? finishedNums.has(numberOf(c.call)!) : finishedCards.has(c.player));
  const lastOf = new Set<string>();
  for (const p of new Set(ordered.map((c) => c.player))) {
    const mine = ordered.filter((c) => c.player === p);
    if (mine.length) lastOf.add(mine[mine.length - 1].call.id);
  }
  const frames: WalkFrame[] = ordered.flatMap((c): WalkFrame[] => {
    const id = c.call.id;
    const mine = refs.filter((r) => r.line.proof.includes(id)).map((r) => ({ ...r, firstProof: r.line.proof[0] === id }));
    const main = primaryOf(mine);
    const shot = c.call.screenshot ?? null;
    const out = !shot && c.call.output.trim() ? shownOutput(c.call) : null;
    const line = shot ? null : callLine(c.call);
    if (c.player === PLAYERS.primary && !isRegistration(c.call)) {
      const f = signUpFrame(c.call);
      const key = keyOf(c.call);
      const caption = actionCaption(c.call, names.get(id)) ?? f.label;
      const text = c.call.after ? "" : f.text;
      const before: WalkFrame = { id, n: 0, player: c.player, seq: c.seq, shot, output: f.output, line, byCode: false, url: urlOf(c.call), label: caption, tag: f.tag, text, also: [], action: caption, note: text, key: c.call.after ? null : key };
      // An action has two pictures: the page just before it, with a pointer where the agent acts, then the page after.
      // Only the method's last action keeps its "after" picture: for the others, the next action's picture shows the
      // same page, and a row of near-identical pictures told the reader nothing (Aryan, 13 December 2026). A key moment
      // on the "after" picture moves to the one picture kept.
      if (!c.call.after) return [before];
      // While the method runs its last action changes with every new action, so its "after" picture is added only once
      // the method is finished: the row only ever grows (Aryan, 13 December 2026: on Stripe it went 7, 6, 7).
      if (!lastOf.has(id) || !methodDone(c)) return [{ ...before, key, text: f.text, note: f.text }];
      const after = `After: ${caption.charAt(0).toLowerCase()}${caption.slice(1)}`;
      return [before, { ...before, id: `${id}-after`, shot: c.call.after, output: null, label: after, text: f.text, action: after, note: f.text, key }];
    }
    const url = urlOf(c.call);
    // A create-by-code frame has no tag and no caption: how it went is said by the method's status chip.
    const byCode = isRegistration(c.call);
    const action = byCode ? "" : (shot ? actionCaption(c.call, names.get(id)) : null) ?? (url ? `Opened ${shortUrl(url)}` : callLabel(c.call));
    const base = { id, n: 0, player: c.player, seq: c.seq, shot, output: out, line, byCode, url, action, key: null };
    // Code's request has no run-log line here ("2: asked our code to register..."): its block already says what it asked.
    if (!main) return [{ ...base, label: callLabel(c.call), tag: byCode ? "" : callTag(c.call), text: byCode ? "" : (c.message ?? callText(c.call)), also: [], note: "" }];
    // A line that was not tried says nothing about this call's result, so code's own tag is kept.
    const tag = byCode ? "" : main.tried ? REACHED_SHORT[main.line.reached] : callTag(c.call);
    const label = main.label ?? callLabel(c.call);
    return [{ ...base, label, tag, text: main.line.whatHappened, also: mine.filter((r) => r !== main && r.label).map((r) => r.label!), note: byCode ? "" : firstSentence(main.line.whatHappened) }];
  });

  const finished = !!w;
  const stopped = !finished && !!opts.runEnded;
  const viewState: WalkView["state"] = finished ? "done" : stopped ? "failed" : "live";

  // Videos: from this run's events, else from the saved guide (the option, then the walkthrough itself).
  const stored = savedVideos(opts.videos ?? (w as { videos?: unknown } | null)?.videos);
  // Once the walkthrough is done, the saved list of videos is the only source of a method's video: a "video" event
  // for a method the list does not name is ignored. Runs before 13 December 2026 announced the whole recording under
  // "Sign up" before it was cut, and dropped it after, so that event pointed to a missing file (Goibibo, 13 December
  // 2026: an empty player and a red "Did not work" for a method that never acted).
  const media: Record<string, MediaEvents> = saved ? {} : finished ? mediaWhenDone(s.media, stored, frames) : s.media;

  // One card per method, in the order the agent took them (Aryan, 13 December 2026): from 13 December 2026 by the
  // method's number, before that by the method's first action. A card appears when its method starts, so the list
  // while the run is live is the start of the list at the end; there are no fixed cards for methods code once ran.
  // A method with only a video or a saved result comes after the methods with actions.
  const cardNames: string[] = [];
  const add = (n: string) => void (cardNames.includes(n) || cardNames.push(n));
  for (const f of frames) add(f.player);
  for (const n of Object.keys(media)) if (n !== PLAYERS.create_by_code) add(n);
  for (const v of stored) if (v.method !== PLAYERS.create_by_code && (cardNames.includes(v.method) || viewState !== "live")) add(v.method);
  const numberOfCard = new Map<string, number>();
  for (const c of ordered) {
    const n = numberOf(c.call);
    if (n !== null && !numberOfCard.has(c.player)) numberOfCard.set(c.player, n);
  }
  // The guide's planned methods: while the walkthrough runs (or after it failed), each one not started yet is a waiting
  // card, so the list is known from the start (Aryan, 13 December 2026).
  const planned = (opts.planned ?? []).filter((n) => n.trim());
  const plannedAt = (n: string) => planned.findIndex((p) => p === n || sameMethod(p, n));
  if (viewState !== "done") for (const n of planned) if (!cardNames.some((c) => c === n || sameMethod(c, n))) cardNames.push(n);
  const started = new Set(frames.map((f) => f.player));
  const numbered = numberOfCard.size > 0;
  const firstAt = (n: string) => cardNames.indexOf(n);
  // From 13 December 2026 the method number is the order, and the plan has the same order. Older runs: the methods
  // already started in the order they started, then the planned ones not started yet.
  const rank = (n: string) =>
    numbered
      ? numberOfCard.has(n)
        ? numberOfCard.get(n)!
        : plannedAt(n) >= 0
          ? plannedAt(n) + 1
          : 1000 + firstAt(n)
      : started.has(n) || media[n]
        ? firstAt(n)
        : 1000 + (plannedAt(n) >= 0 ? plannedAt(n) : 500 + firstAt(n));
  cardNames.sort((a, b) => rank(a) - rank(b));
  // The methods the agent said it finished (finish_method), by card name: their live state ends there.
  const finishedNow = new Set<string>();
  for (const c of finishCalls) {
    const n = numberOf(c.call);
    const name = n !== null ? [...numberOfCard.entries()].find(([, v]) => v === n)?.[0] : c.player;
    if (name) finishedNow.add(name);
  }

  // The live picture goes to the method the agent is on now: the one of its newest action (or, before its first action,
  // of the newest "live" event). One browser serves every method, so the stream follows the agent's actions, not the
  // "live" events alone: those came late or not at all when a method used no browser, and the picture stayed on the
  // method before (Atlassian, 13 December 2026). A method whose actions so far are only code's registration request
  // has no live picture. A method the agent said it finished is not live.
  const streaming = Object.entries(media)
    .filter(([, m]) => m.live)
    .sort(([, a], [, b]) => b.live!.seq - a.live!.seq)[0];
  const streamOpen = !!streaming && !streaming[1].ended && !streaming[1].video && !streaming[1].failed;
  const actions = s.calls.filter((c) => c.call.tool !== "new_route" && c.call.tool !== "finish_method");
  const latest = [
    ...actions.map((c) => ({ seq: c.seq, name: place(c) })),
    ...Object.entries(media).flatMap(([name, m]) => (m.live ? [{ seq: m.live.seq, name }] : [])),
  ].sort((a, b) => b.seq - a.seq)[0]?.name;
  // Fetching an address, reading a doc and code's registration request are not browser work: a method with only those
  // has no live picture and no video area, as it gets no clip (Stripe's MCP method, 13 December 2026).
  const browserUsed = (n: string) => actions.some((c) => place(c) === n && !FETCHES.includes(c.call.tool)) || (actions.length === 0 && !!media[n]?.live);
  const liveNow = streamOpen && latest && !finishedNow.has(latest) && browserUsed(latest) ? latest : null;
  const streamUrl = streaming?.[1].live?.url ?? null;
  const working = new Set<string>();
  if (viewState === "live" && latest && !finishedNow.has(latest)) working.add(latest);
  // When the run failed, the method it stopped: the newest one, unless its stream had already ended.
  const stoppedAt = viewState === "failed" && latest && !media[latest]?.ended ? latest : null;

  const players: WalkPlayer[] = cardNames.map((id) => {
    const mine = frames.filter((f) => f.player === id).map((f, i) => ({ ...f, n: i + 1 }));
    const started = mine.length > 0 || !!media[id];
    const phase: WalkPlayer["phase"] = working.has(id) ? "working" : started || viewState === "done" ? "finished" : "waiting";
    const stopped = id === stoppedAt;
    const lastShot = [...mine].reverse().find((f) => f.shot)?.shot ?? null;
    const m =
      id === PLAYERS.create_by_code
        ? null
        : stopped
          ? lastShot
            ? { kind: "stopped" as const, shot: lastShot }
            : null
          : mediaOf(id === liveNow && streamUrl && !media[id]?.live ? { ...NO_MEDIA, live: { url: streamUrl, seq: 0, t: mine[0] ? (ordered.find((c) => c.call.id === mine[0].id.replace(/-after$/, ""))?.t ?? 0) : 0 } } : media[id], stored.find((v) => v.method === id) ?? null, mine, viewState, s.done?.t ?? null, id === liveNow, working.has(id));
    // Moved on from while the walkthrough runs, with a picture of its own: keep the area, with its last screenshot.
    // A method with no screenshot gets no video at all (its clip is cut from its screenshots' moments): its area says so.
    const hadArea = id !== PLAYERS.create_by_code && (lastShot !== null || (!!media[id]?.live && browserUsed(id)));
    const later = !m && viewState === "live" && id !== liveNow && !working.has(id) && hadArea;
    // A method with no screenshot gets no clip: it has no video area at all once it is not live (Aryan, 13 December 2026:
    // an empty "No video" box on Stripe's MCP method was noise).
    const noArea = lastShot === null && id !== liveNow && m?.kind !== "video";
    const shown: WalkMedia | null = noArea ? null : later ? { kind: "later", shot: lastShot } : m;
    return { id, title: methodTitle(id), about: "", frames: mine, status: null, popSeq: null, phase, media: shown, stopped };
  });
  // Each method's one status comes from methodStatuses(guide), and only once the walkthrough is done. A method that
  // holds code's registration request keeps its own status: code's answer shows inside the card, as its own block, so
  // the card's chip never says "App created" for a sign-up that was refused (Typeform, 12 December 2026).
  if (w && opts.statuses) {
    for (const p of players) {
      p.status = opts.statuses.find((x) => x.name === p.id) ?? null;
      if (p.status?.status === "worked") p.popSeq = s.done?.seq ?? 0;
    }
  }
  const start = saved ? 0 : (s.first?.t ?? 0);
  const end = saved ? saved.durationMs / 1000 : s.done ? s.done.t : null;

  const pages = frames.filter((f) => !f.byCode && f.player !== PLAYERS.create_by_code && f.player !== PLAYERS.primary).length;
  // The methods the agent started; one not started (still waiting) was not tried.
  // A method the agent's own result calls "Not tried" is not counted, even when it read a page for it.
  const tried = players.filter((p) => p.phase !== "waiting" && !/^Not tried/.test(p.status?.label ?? "")).length;
  const signUpSteps = frames.filter((f) => f.player === PLAYERS.primary).length;
  // "Agent verified" has one source: agentVerifiedSteps(guide), counted by the page from the saved guide.
  const verified = opts.verifiedCount ?? 0;
  const last = frames[frames.length - 1];
  let activity: Activity;
  if (viewState === "live") {
    // One plain line: which method, then what the agent just did (Aryan, 13 December 2026: not "Opened a page: opened").
    const at = last ? players.findIndex((p) => p.id === last.player) : -1;
    const who = last ? `Method ${at + 1}, ${methodTitle(last.player).replace(/^The /, "the ")}` : "";
    const did = !last
      ? ""
      : last.byCode
        ? `asked ${last.url ? host(last.url) : "the provider"} to create an app: ${callLine(ordered[ordered.length - 1].call).result.replace(/ \(HTTP \d+\)$/, "")}`
        : last.action
          ? lowerFirst(last.action.replace(/^After: /, ""))
          : last.line
            ? `${lowerFirst(last.line.what)}: ${last.line.result}`
            : lowerFirst(last.label);
    activity = last ? { phrase: `${who}: ${did}`, tool: "magnifier" } : { phrase: "Starting with the guide's steps", tool: "globe" };
  } else if (viewState === "failed") {
    activity = { phrase: "Stopped before it finished", tool: "warn" };
  } else if (w?.failure) {
    activity = { phrase: `Stopped early: ${w.failure}`, tool: "warn" };
  } else {
    activity = { phrase: `${plural(tried, "method", "methods")} tried${verified ? `, ${plural(verified, "step", "steps")} done by our agent` : ""}`, tool: "check" };
  }

  const agent: AgentView = {
    id: "walkthrough",
    role: null,
    name: "Walkthrough agent",
    short: "Walkthrough",
    state: viewState,
    start,
    end: viewState === "failed" ? (last ? Math.max(start, ...ordered.map((c) => c.t)) : start) : end,
    rows: [],
    activity,
    counts: viewState === "live" ? (pages === 0 && signUpSteps > 0 ? plural(signUpSteps, "sign-up action", "sign-up actions") : plural(pages, "page", "pages")) : null,
    seq: saved ? 0 : (s.first?.seq ?? 0),
  };
  const reason = viewState === "failed" ? stopReason(opts.runError) : null;
  return { source: saved ? "saved" : "live", state: viewState, attached: finished, players, start, end, reason, agent, summary: w?.summary?.trim() || null };
}

/**
 * The media events of a finished walkthrough, checked against its saved videos: a video the list does not name is
 * dropped. A method left with nothing (no live picture and no actions) is dropped too, so it gets no card; one that
 * was live keeps its entry, marked failed, so it never waits for a video that will not come.
 */
export function mediaWhenDone(media: Record<string, MediaEvents>, stored: { method: string }[], frames: { player: string }[]): Record<string, MediaEvents> {
  const out: Record<string, MediaEvents> = {};
  for (const [name, m] of Object.entries(media)) {
    if (!m.video || stored.some((v) => v.method === name)) {
      out[name] = m;
      continue;
    }
    if (!m.live && !frames.some((f) => f.player === name)) continue;
    out[name] = { ...m, video: null, failed: true };
  }
  return out;
}

/**
 * The video area of one browser method, from its events, else the saved video; null when there is neither.
 * `liveNow`: this method has the newest "live" event. A method the agent has moved on from, with no "live_end" or
 * video yet, has no video area while the walkthrough runs: its screenshots show until its video comes.
 */
function mediaOf(m: MediaEvents | undefined, stored: { file: string; durationMs: number | null } | null, frames: WalkFrame[], state: WalkView["state"], doneT: number | null, liveNow: boolean, working = false): WalkMedia | null {
  if (m?.video) return { kind: "video", url: m.video.url, file: null, durationMs: m.video.durationMs, seq: m.video.seq };
  // A replay knows the finished guide's videos while a method still runs: the recording stands in for the live picture.
  // A real run never has them before it ends, so it shows the live browser.
  if (stored && state === "live" && working && m?.live && !m.ended) return { kind: "replay", file: stored.file, since: m.live.t };
  if (stored) return { kind: "video", url: null, file: stored.file, durationMs: stored.durationMs, seq: 0 };
  const shot = [...frames].reverse().find((f) => f.shot)?.shot ?? null;
  if (m?.failed) return { kind: "failed", shot };
  if (!m || (!m.live && !m.ended)) return null;
  // The run stopped before the video came: it will not come.
  if (state === "failed") return { kind: "failed", shot };
  if (state === "live" && !m.ended && !liveNow) return null;
  // A stream not closed by the time the walkthrough is done is over too.
  if (m.ended || state === "done" || !m.live) return { kind: "making", since: m.endT ?? doneT ?? m.live?.t ?? 0 };
  return { kind: "live", url: m.live.url, since: m.live.t };
}

/** The row of a walkthrough that has not started: waiting like the writer and checker, or stopped by the run's error. */
function waitView(failed: boolean): WalkView {
  const agent: AgentView = {
    id: "walkthrough",
    role: null,
    name: "Walkthrough agent",
    short: "Walkthrough",
    state: failed ? "failed" : "wait",
    start: null,
    end: null,
    rows: [],
    activity: failed ? { phrase: "Stopped by the error", tool: "warn" } : { phrase: "Waiting for the checker", tool: "globe" },
    counts: null,
    seq: 0,
  };
  return { source: "live", state: failed ? "failed" : "wait", attached: false, players: [], start: 0, end: null, reason: null, agent, summary: null };
}

/** The phase strip with "Walk through" before Ready, when the run has a walkthrough. Ready waits while it runs. */
export function withWalkPhase(phases: PhaseView[], w: WalkView | null): PhaseView[] {
  if (!w) return phases;
  const notStarted = w.state === "wait" || (w.state === "failed" && w.players.length === 0);
  const state: PhaseView["state"] = notStarted ? "future" : w.state === "live" ? "active" : w.state === "failed" ? "failed" : "done";
  const walk: PhaseView = { id: WALK_PHASE.id, name: WALK_PHASE.name, state, start: w.source === "live" && !notStarted ? w.start : null, end: w.source === "live" && !notStarted ? w.end : null, typical: WALK_PHASE.typical };
  const out = phases.map((p) => (p.id === "ready" && w.state === "live" && p.state === "done" ? { ...p, state: "future" as const } : p));
  const at = out.findIndex((p) => p.id === "ready");
  return at < 0 ? [...out, walk] : [...out.slice(0, at), walk, ...out.slice(at)];
}

// ---------------------------------------------------------------------------
// Where the viewer is in a player.

/** index: the frame shown (a slot past the last frame is the "waiting" placeholder). follow: move to each new frame. */
export type PlayerPos = { index: number; follow: boolean };

/** A live player opens on its newest frame and follows; a finished one opens on its first frame. */
export const startPos = (frames: number, live: boolean): PlayerPos => (live ? { index: Math.max(0, frames - 1), follow: true } : { index: 0, follow: false });

/** New frames arrived: follow them, unless the viewer went back to an earlier frame. */
export const posOnFrames = (p: PlayerPos, frames: number): PlayerPos => (p.follow ? { index: Math.max(0, frames - 1), follow: true } : p);

/** The viewer moved to `index` of `slots` (frames plus the placeholder, if shown). Going to the newest frame follows again. */
export function posGo(index: number, frames: number, slots: number, live: boolean): PlayerPos {
  const i = Math.max(0, Math.min(slots - 1, index));
  return { index: i, follow: live && i >= frames - 1 };
}
