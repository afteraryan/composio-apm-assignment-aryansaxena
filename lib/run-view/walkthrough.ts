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
import { PLAYERS, playerOf, sameMethod, wasTried, type Line, type LoggedCall, type MethodStatus, type Player, type Walkthrough, type WalkthroughEventData } from "../guide/walkthrough";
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
};

/** typical: seconds, the mean of three full runs on 12 December 2026 (pipedrive 205, typeform 311, miro 262; see TYPICAL in model.ts). */
export const WALK_PHASE = { id: "walkthrough", name: "Walk through", typical: 259 } as const;

/** Short names of the players; PLAYERS (lib/guide/walkthrough.ts) says what each one does. */

// ---------------------------------------------------------------------------
// Reducer: events in, calls out.

type WalkCall = { call: LoggedCall; player: Player; seq: number; t: number; message: string | null };
/** What the events said of one method's browser stream and video. */
type MediaEvents = { live: { url: string; seq: number; t: number } | null; ended: boolean; endT: number | null; video: { url: string; durationMs: number | null; seq: number } | null; failed: boolean };
export type WalkState = {
  calls: WalkCall[];
  done: { walkthrough: Walkthrough; seq: number; t: number } | null;
  first: { seq: number; t: number } | null;
  /** By method name ("Sign up", "Browser", or a method the agent named). */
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
  const method = typeof d.method === "string" ? d.method.trim() : "";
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
    return [{ method: o.method.trim(), file: o.file, durationMs: typeof o.durationMs === "number" ? o.durationMs : null }];
  });
}

/** Adds one run event. Events of other kinds leave the state as it is; a call seen twice (by id) is replaced. */
export function reduceWalk(s: WalkState, e: RunEvent): WalkState {
  if (e.kind !== "walkthrough") return s;
  const d = e.data as WalkthroughEventData | MediaEventData | undefined;
  if (d && MEDIA_TYPES.includes(d.type)) return reduceMedia(s, e, d as MediaEventData);
  if (!d || (d.type !== "call" && d.type !== "done")) return s;
  const first = s.first ?? { seq: e.seq, t: sec(e) };
  if (d.type === "done") return d.walkthrough ? { ...s, first, done: { walkthrough: d.walkthrough, seq: e.seq, t: sec(e) } } : s;
  if (!d.call?.id) return s;
  // Runs logged before methods had names carry the old keys: read them as today's names.
  const legacy: Record<string, string> = { create_by_code: PLAYERS.create_by_code, browser: PLAYERS.browser, sign_up: PLAYERS.sign_up };
  const named = d.player ? (legacy[d.player] ?? d.player) : playerOf(d.call);
  const c: WalkCall = { call: d.call, player: named, seq: e.seq, t: sec(e), message: e.message || null };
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
};

/** Which status a method shows when two apply: the one that says the most. */
const STATUS_RANK: Record<MethodStatus["status"], number> = { worked: 0, blocked: 1, failed: 2, neutral: 3 };

/**
 * The method each call shows under. Code's registration request goes on the method the agent asked it for (the guide's
 * registration.method once known, else the method named on the call), when that method has its own card from the
 * agent's other calls. With no method, or the guide's own route ("Sign up", "Browser"), it stays under "Create by code".
 */
function placeCode(calls: WalkCall[], codeMethod: string | null | undefined): (c: WalkCall) => Player {
  const others = [...new Set(calls.filter((c) => c.player !== PLAYERS.create_by_code).map((c) => c.player))];
  return (c) => {
    if (c.player !== PLAYERS.create_by_code) return c.player;
    const fromCall = typeof c.call.method === "string" ? c.call.method : typeof c.call.input.method === "string" ? c.call.input.method : null;
    const named = codeMethod !== undefined ? codeMethod : fromCall;
    if (!named?.trim() || sameMethod(named, PLAYERS.sign_up) || sameMethod(named, PLAYERS.browser) || sameMethod(named, PLAYERS.create_by_code)) return c.player;
    const n = named.trim().toLowerCase();
    return others.find((o) => o.toLowerCase() === n) ?? others.find((o) => o !== PLAYERS.sign_up && o !== PLAYERS.browser && sameMethod(o, named)) ?? c.player;
  };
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
  // The agent announcing a new route (tool new_route) is not a frame: the route shows as its own method card.
  const sortedCalls = calls.filter((c) => c.call.tool !== "new_route").sort((a, b) => a.call.at.localeCompare(b.call.at) || a.seq - b.seq);
  // Code's registration request goes on the method the agent asked for it, when that method has its own card.
  const place = placeCode(sortedCalls, opts.codeMethod);
  const ordered = sortedCalls.map((c) => ({ ...c, player: place(c) }));

  const refs = w ? linesOf(w, steps) : [];
  const frames: WalkFrame[] = ordered.flatMap((c): WalkFrame[] => {
    const id = c.call.id;
    const mine = refs.filter((r) => r.line.proof.includes(id)).map((r) => ({ ...r, firstProof: r.line.proof[0] === id }));
    const main = primaryOf(mine);
    const shot = c.call.screenshot ?? null;
    const out = !shot && c.call.output.trim() ? shownOutput(c.call) : null;
    const line = shot ? null : callLine(c.call);
    if (c.player === PLAYERS.sign_up) {
      const f = signUpFrame(c.call);
      const key = keyOf(c.call);
      const text = c.call.after ? "" : f.text;
      const before: WalkFrame = { id, n: 0, player: c.player, seq: c.seq, shot, output: f.output, line, byCode: false, url: urlOf(c.call), label: f.label, tag: f.tag, text, also: [], action: f.label, note: text, key: c.call.after ? null : key };
      // An action has two pictures: the page just before it, with a pointer where the agent acts, then the page after.
      if (!c.call.after) return [before];
      const after = `After: ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}`;
      return [before, { ...before, id: `${id}-after`, shot: c.call.after, output: null, label: after, text: f.text, action: after, note: f.text, key }];
    }
    const url = urlOf(c.call);
    // A create-by-code frame has no tag and no caption: how it went is said by the method's status chip.
    const byCode = isRegistration(c.call);
    const action = byCode ? "" : url ? `Opened ${shortUrl(url)}` : callLabel(c.call);
    const base = { id, n: 0, player: c.player, seq: c.seq, shot, output: out, line, byCode, url, action, key: null };
    if (!main) return [{ ...base, label: callLabel(c.call), tag: byCode ? "" : callTag(c.call), text: c.message ?? callText(c.call), also: [], note: "" }];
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
  const media: Record<string, MediaEvents> = saved ? {} : s.media;

  // One card per method. A live walkthrough shows the three methods code always runs from the start, in this order;
  // methods the agent names come after them, in the order they first showed up. Once code's registration request has
  // gone on the method the agent asked it for, there is no separate "Create by code" card.
  const FIXED: string[] = [PLAYERS.sign_up, PLAYERS.create_by_code, PLAYERS.browser];
  const codeMoved = frames.some((f) => f.byCode && f.player !== PLAYERS.create_by_code);
  const names: string[] = viewState === "done" ? [] : FIXED.filter((n) => !(codeMoved && n === PLAYERS.create_by_code));
  const add = (n: string) => void (names.includes(n) || names.push(n));
  for (const f of frames) add(f.player);
  for (const n of Object.keys(media)) if (n !== PLAYERS.create_by_code) add(n);
  for (const v of stored) if (v.method !== PLAYERS.create_by_code && (names.includes(v.method) || viewState !== "live")) add(v.method);
  const rank = (n: string) => (FIXED.includes(n) ? FIXED.indexOf(n) : FIXED.length + names.indexOf(n));
  names.sort((a, b) => rank(a) - rank(b));

  // The method whose browser streams now: the one with the newest "live" event, while its stream has not ended. The
  // agent sends "live" each time it moves to a new method, so an earlier method shows its screenshots, then its video.
  const streaming = Object.entries(media)
    .filter(([, m]) => m.live)
    .sort(([, a], [, b]) => b.live!.seq - a.live!.seq)[0];
  const liveNow = streaming && !streaming[1].ended && !streaming[1].video && !streaming[1].failed ? streaming[0] : null;
  // The method the agent is on now: the one of its newest call or stream, and the one whose browser streams now.
  const latest = [
    ...s.calls.filter((c) => c.call.tool !== "new_route").map((c) => ({ seq: c.seq, name: place(c) })),
    ...Object.entries(media).flatMap(([name, m]) => (m.live ? [{ seq: m.live.seq, name }] : [])),
  ].sort((a, b) => b.seq - a.seq)[0]?.name;
  const working = new Set<string>();
  if (viewState === "live") {
    if (latest) working.add(latest);
    if (liveNow) working.add(liveNow);
  }
  // When the run failed, the method it stopped: the newest one, unless its stream had already ended.
  const stoppedAt = viewState === "failed" && latest && !media[latest]?.ended ? latest : null;

  const players: WalkPlayer[] = names.map((id) => {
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
          : mediaOf(media[id], stored.find((v) => v.method === id) ?? null, mine, viewState, s.done?.t ?? null, id === liveNow);
    return { id, title: id, about: "", frames: mine, status: null, popSeq: null, phase, media: m, stopped };
  });
  // Each method's one status comes from methodStatuses(guide), and only once the walkthrough is done.
  // A method that holds code's registration request shows code's result when it says more than the method's own.
  if (w && opts.statuses) {
    const code = opts.statuses.find((x) => x.name === PLAYERS.create_by_code) ?? null;
    for (const p of players) {
      const own = opts.statuses.find((x) => x.name === p.id) ?? null;
      const withCode = code && p.id !== PLAYERS.create_by_code && p.frames.some((f) => f.byCode) ? { ...code, name: p.id } : null;
      p.status = [own, withCode].filter((x): x is MethodStatus => x !== null).sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])[0] ?? null;
      if (p.status?.status === "worked") p.popSeq = s.done?.seq ?? 0;
    }
  }
  const start = saved ? 0 : (s.first?.t ?? 0);
  const end = saved ? saved.durationMs / 1000 : s.done ? s.done.t : null;

  const pages = frames.filter((f) => !f.byCode && f.player !== PLAYERS.create_by_code && f.player !== PLAYERS.sign_up).length;
  // The methods the agent started; one not started (still waiting) was not tried.
  const tried = players.filter((p) => p.phase !== "waiting").length;
  const signUpSteps = frames.filter((f) => f.player === PLAYERS.sign_up).length;
  // "Agent verified" has one source: agentVerifiedSteps(guide), counted by the page from the saved guide.
  const verified = opts.verifiedCount ?? 0;
  const last = frames[frames.length - 1];
  let activity: Activity;
  if (viewState === "live") {
    activity = last
      ? {
          phrase:
            last.byCode
              ? `Asked the provider to create an app: ${callLine(ordered[ordered.length - 1].call).result.replace(/ \(HTTP \d+\)$/, "")}`
              : last.player === PLAYERS.sign_up
                ? `Signing up: ${last.label}`
                : `Opened ${last.url ? host(last.url) : "a page"}: ${last.tag}`,
          tool: "magnifier",
        }
      : { phrase: "Opening the guide's pages with no account", tool: "globe" };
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
  return { source: saved ? "saved" : "live", state: viewState, attached: finished, players, start, end, reason, agent };
}

/**
 * The video area of one browser method, from its events, else the saved video; null when there is neither.
 * `liveNow`: this method has the newest "live" event. A method the agent has moved on from, with no "live_end" or
 * video yet, has no video area while the walkthrough runs: its screenshots show until its video comes.
 */
function mediaOf(m: MediaEvents | undefined, stored: { file: string; durationMs: number | null } | null, frames: WalkFrame[], state: WalkView["state"], doneT: number | null, liveNow: boolean): WalkMedia | null {
  if (m?.video) return { kind: "video", url: m.video.url, file: null, durationMs: m.video.durationMs, seq: m.video.seq };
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
  return { source: "live", state: failed ? "failed" : "wait", attached: false, players: [], start: 0, end: null, reason: null, agent };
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
