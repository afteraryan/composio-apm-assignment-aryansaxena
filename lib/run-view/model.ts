/**
 * What the run page shows, derived from a run's events and nothing else: events in, view model out.
 *
 * Pure and deterministic, so the same events always give the same page and a page opened late shows the right state
 * at once. Every row and agent has an id built from the event that created it, so the page can keep its elements
 * when new events arrive (rows are only appended or changed in place).
 *
 * Runs recorded before 2026-12-10 have no agent tags, no searcher start or finish events, no writer drafts and no
 * early logo. For them, all searches and page reads of the search phase go into one "Searchers" drawer (which searcher
 * made each one is not recorded, so none is guessed), reads after the writer started are the writer's (the writer
 * starts only when every searcher has finished), and the logo appears when it was saved.
 */
import { safeUrl } from "../guide/safe-url";
import { loginWords } from "../guide/composio-support";
import type { AgentEventData, DoneData, DraftEventData, EarlyAnswerData, LogoEventData, RunEvent } from "../guide/schema";

export type Tool = "globe" | "magnifier" | "link" | "pencil" | "quote" | "check" | "warn";
export type Tone = "ok" | "warn" | "fail";

export type Row = {
  /** Stable key. */
  id: string;
  /** The event that created the row. */
  seq: number;
  kind: "search" | "read" | "endpoint" | "warn" | "note" | "plan" | "section" | "step" | "write" | "check";
  icon: Tool;
  /** Dim verb before the content; already the live or the done form. */
  verb: string;
  /** Plain content. For reads, the page titles joined with commas. */
  content: string;
  /** For reads: each page title, in order, so new ones can be added without touching the earlier ones. */
  titles?: string[];
  /** Coloured parts of the content, when it has some (the second check's counts). */
  segments?: { text: string; tone?: Tone }[];
  live: boolean;
  /** Seconds since the run started. */
  t: number;
  end: number | null;
  url?: string;
  /** A writer row from an answer the writer later started again: kept in place, dimmed, not counted. */
  superseded?: boolean;
};

export type Activity = { phrase: string; tool: Tool };

export type AgentState = "wait" | "live" | "done" | "failed";

export type AgentView = {
  id: string;
  /** Dim word before the name in the name tag ("Searcher"), or null. */
  role: string | null;
  name: string;
  /** Shorter name for narrow screens. */
  short: string | null;
  state: AgentState;
  start: number | null;
  end: number | null;
  rows: Row[];
  /** What the header says: the live activity, the waiting line, or the finished summary. */
  activity: Activity;
  /** Compact counts shown while the agent works, for example "2 searches, 5 pages". */
  counts: string | null;
  /** The event at which the drawer appeared. */
  seq: number;
};

export type PhaseId = "composio" | "search" | "write" | "check" | "ready";
/** "notfound": the last phase of a run that found no such app. It ended, but nothing is ready. "walkthrough" is added by
 * walkthrough.ts, only for runs that have one. */
export type PhaseView = { id: PhaseId | "walkthrough"; name: string; state: "future" | "active" | "done" | "failed" | "notfound"; start: number | null; end: number | null; typical: number };

export type ComposioView =
  | { state: "checking" }
  | { state: "answered"; seq: number; heading: string; body: string; links: { label: string; href: string }[] }
  | { state: "none" };

export type FinishedView = {
  seq: number;
  outcome: "ready" | "no_oauth" | "incomplete" | "not_found";
  message: string;
  slug: string | null;
  took: number;
  /** Agents that started work in this run. */
  agents: number;
  searches: number;
  pages: number;
  quotes: { found: number; total: number } | null;
  checked: { supported: number; partly: number; not: number; repaired: number } | null;
};

export type FailedView = { seq: number; message: string; notFound: boolean; interrupted: boolean; /** The log ended while the run still waited for a free slot (the server restarted). */ neverStarted: boolean; took: number };

export type RunModel = {
  provider: string;
  /** Epoch ms at which the run started, from the events' own clock. */
  startEpochMs: number | null;
  /** Seconds since the start, of the newest event. */
  lastT: number;
  lastSeq: number;
  logo: { url: string; seq: number } | null;
  composio: ComposioView;
  phases: PhaseView[];
  /** True while the run waits for a free slot: no phase is active. */
  waiting: boolean;
  /** How many guides are ahead of this one while it waits (from the latest waiting event); null when it is not waiting. */
  queueAhead: number | null;
  /** False while the run waits and for a run that never started: no hint and no timer, because no time is running. */
  headerRight: boolean;
  /** "Starting 4 searchers", shown until the drawers appear. */
  starting: { shown: boolean; text: string };
  agents: AgentView[];
  /** Warnings no agent produced and none was working at the time. */
  notices: Row[];
  finished: FinishedView | null;
  failed: FailedView | null;
  /** True when this run has no agent tags, so its searchers share one drawer. */
  legacy: boolean;
};

/**
 * Usual length of each phase in seconds; sets the width of each part of the phase strip and the time left estimate.
 * Measured on 12 December 2026 as the mean of the three full runs of the current pipeline (data/runs pipedrive-mxjt3rvl,
 * typeform-mxjtavlh, miro-mxkd97jj): search 169, 129, 116; write 250, 72, 106; check (to the walkthrough's start) 101,
 * 76, 113. The walkthrough's own length is WALK_PHASE in walkthrough.ts. calendly-mxjq1t98 is left out: it ran an
 * earlier pipeline whose walkthrough stopped after one look.
 */
export const TYPICAL: Record<PhaseId, number> = { composio: 2, search: 138, write: 143, check: 97, ready: 0 };

/** The phases that come before the guide is ready to read (the walkthrough runs after it is). */
const BEFORE_READY: PhaseId[] = ["composio", "search", "write", "check"];

/**
 * About how many minutes are left until the guide is ready (the check ends), from the usual length of each phase: what
 * remains of the newest phase that has started, plus the phases that have not started. Never below 1. Null when no
 * phase has started (the run waits), once the check is over (the walkthrough started, or the run is done) or when a
 * phase failed. `phases` may include the walkthrough phase (withWalkPhase).
 */
export function minutesLeft(phases: PhaseView[], t: number): number | null {
  if (phases.some((p) => p.state === "failed" || p.state === "notfound")) return null;
  if (phases.some((p) => p.id === "ready" && p.state === "done")) return null;
  if (phases.some((p) => p.id === "walkthrough" && p.start !== null)) return null;
  const list = BEFORE_READY.map((id) => phases.find((p) => p.id === id)).filter((p): p is PhaseView => !!p);
  if (list.some((p) => p.id === "check" && p.state === "done")) return null;
  // The newest phase that has started is the current one; anything before it counts as over (the Composio check
  // runs beside the search and is not waited for).
  let at = -1;
  list.forEach((p, i) => {
    if (p.start !== null && p.state === "active") at = i;
  });
  if (at < 0) return null;
  const cur = list[at];
  let secs = Math.max(0, TYPICAL[cur.id as PhaseId] - (t - (cur.start ?? t)));
  for (const p of list.slice(at + 1)) if (p.state === "future") secs += TYPICAL[p.id as PhaseId];
  return Math.max(1, Math.round(secs / 60));
}
const PHASE_NAMES: Record<PhaseId, string> = { composio: "Check Composio", search: "Search", write: "Write", check: "Check claims", ready: "Ready" };

/** Display names of the searchers the pipeline runs (lib/agent/searcher.ts SEARCH_GROUPS). Unknown names are shown as they are. */
const SEARCHER_NAMES: Record<string, { name: string; short: string | null }> = {
  app: { name: "app", short: null },
  review: { name: "review", short: null },
  reports: { name: "reports", short: null },
  "cost-and-alternate-methods": { name: "cost and alternate methods", short: "cost" },
  // Runs before 12 December 2026.
  "cost-and-other-ways": { name: "cost and other ways", short: "cost" },
};
const DEFAULT_SEARCHERS = 4;

/** Writer answer fields grouped into the parts of the guide a reader knows. Fields in one group share one row. */
const DRAFT_GROUPS: [string, string[]][] = [
  ["Overview", ["provider", "providerFound", "summary", "overview"]],
  ["Answers to the setup questions", ["oauth", "facts"]],
  ["Who can connect at each stage", ["stages"]],
  ["Time", ["time", "timeNotes"]],
  ["Cost", ["costNotes"]],
  ["Alternate methods", ["otherWays", "alternateMethods"]],
  ["Prerequisites", ["beforeYouStart"]],
  ["Time and cost at a glance", ["cost", "timing"]],
  ["Setup difficulty", ["overallDifficulty", "difficultyLines", "parts"]],
  ["What can block you", ["blockers"]],
  ["Scopes", ["scopes"]],
  ["What we could not find out", ["couldNotVerify"]],
  ["Statements to check", ["textClaims"]],
];
const GROUP_OF = new Map(DRAFT_GROUPS.flatMap(([label, keys]) => keys.map((k) => [k, label] as const)));
const groupOf = (key: string) => GROUP_OF.get(key) ?? key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

// ---------------------------------------------------------------------------
// Small text helpers, shared with the components.

export const sec = (e: RunEvent) => e.elapsedMs / 1000;

export function fmt(s: number): string {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

export function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u.replace(/^https?:\/\//, "").split("/")[0];
  }
}

const normUrl = (u: string) => u.replace(/[#?].*$/, "").replace(/\/+$/, "");

const WORDS: Record<string, string> = { oauth: "OAuth", api: "API", apis: "APIs", mcp: "MCP", rest: "REST", sso: "SSO", faq: "FAQ", url: "URL", urls: "URLs", hc: "Help centre", en: "", us: "" };

/** A readable page title from the address alone (events do not carry the page's own title). */
export function titleOf(u: string, provider?: string): string {
  const t = rawTitle(u);
  if (!provider || !/^[\w .-]+$/.test(provider)) return t;
  const p = provider.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return t.replace(new RegExp(`\\b${p}s\\b`, "gi"), `${provider}\u2019s`).replace(new RegExp(`\\b${p}\\b`, "gi"), provider);
}

function rawTitle(u: string): string {
  let parts: string[] = [];
  try {
    parts = new URL(u).pathname.split("/").filter(Boolean);
  } catch {
    return u;
  }
  const last = parts[parts.length - 1];
  if (!last) return host(u);
  if (parts.some((p) => p.startsWith(".well-known"))) return last.includes("openid") ? "OpenID configuration" : "OAuth server metadata";
  if (/^\d+(-|$)/.test(last)) {
    const named = last.replace(/^\d+-?/, "");
    if (named) return humanize(named);
    const prev = parts[parts.length - 2];
    if (prev && prev !== "articles") return `${humanize(prev)} ${last}`;
    return /^(help|support|community)\./.test(new URL(u).hostname) ? `Help article ${last}` : `Article ${last}`;
  }
  return humanize(last.replace(/\.(html?|md|php|aspx?)$/i, ""));
}

function humanize(slug: string): string {
  const words = decodeURIComponent(slug)
    .replace(/[-_]\d{3,}$/, "")
    .split(/[-_+]+/)
    .filter(Boolean)
    .map((w) => (w.toLowerCase() in WORDS ? WORDS[w.toLowerCase()] : w))
    .filter(Boolean);
  const s = words.join(" ").replace(/\b(doesn|don|isn|can|won|didn|aren|wasn) t\b/g, "$1’t");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const lowerFirst = (s: string) => (/^(Step|OAuth|API|MCP)\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------

type Draft = { searches: number; pages: Set<string> };

/** Derive the page's model from the events (in any order; duplicates by seq are ignored). */
export function deriveRunModel(input: RunEvent[], opts: { input?: string | null; legacy?: boolean } = {}): RunModel {
  const seen = new Set<number>();
  const all = [...input].sort((a, b) => a.seq - b.seq).filter((e) => !seen.has(e.seq) && seen.add(e.seq));
  // Events from the time the run only waited in the queue. They name the app and say how many guides are ahead, but
  // they are not part of the research time: the timer and the phases start from the first other event.
  const isQueueEvent = (e: RunEvent) => e.kind === "status" && e.data?.queued === true;
  const queueEvents = all.filter(isQueueEvent);
  const events = all.filter((e) => !isQueueEvent(e));
  const first = events[0];
  const last = events[events.length - 1];
  const queuedNow = events.length === 0 && queueEvents.length > 0 ? queueEvents[queueEvents.length - 1] : null;

  const statusData = all.find((e) => e.kind === "status" && typeof e.data?.providerName === "string")?.data;
  const earlyEv = events.find((e) => e.kind === "early_answer");
  const early = earlyEv?.data as EarlyAnswerData | undefined;
  const provider = (statusData?.providerName as string | undefined) ?? early?.providerName ?? opts.input ?? "this app";

  const doneEv = events.find((e) => e.kind === "done");
  const errorEv = events.find((e) => e.kind === "error");
  const endEv = doneEv ?? errorEv ?? null;
  // The log ended while the run still waited (a restart): only queue events, then the interrupted error. Nothing ran.
  const neverStarted = !!errorEv && !doneEv && queueEvents.length > 0 && events.every((e) => e.kind === "error") && /interrupted before it finished/.test(errorEv.message);

  // Phase boundaries.
  const startedEv = events.find((e) => e.kind === "status" && /^\d+ searchers started/.test(e.message));
  const researchEv = events.find((e) => e.kind === "status" && e.message === "Research started");
  const searchStart = startedEv ?? researchEv ?? null;
  const writerEv =
    events.find((e) => e.kind === "status" && /^Writing the guide from/.test(e.message)) ??
    // The single-agent pipeline has no separate writer: its writing starts with its answer.
    (startedEv ? undefined : events.find((e) => e.kind === "status" && /^Writing the guide\. /.test(e.message)));
  const writingEv = events.find((e) => e.kind === "status" && /^Writing the guide\. /.test(e.message));
  const checkEv = events.find((e) => e.kind === "verify");

  const searcherNames = startedEv ? startedEv.message.replace(/^\d+ searchers started:\s*/, "").split(/,\s*/).filter(Boolean) : [];
  const tagged = events.some((e) => e.kind === "agent" || (e.agent && searcherNames.includes(e.agent)));
  const legacy =
    opts.legacy ??
    (!!searchStart &&
      !tagged &&
      (!startedEv || events.some((e) => (e.kind === "search" || e.kind === "read") && e.seq > searchStart.seq) || !!writerEv || !!endEv));

  // ---- Phases
  const t = (e: RunEvent | null | undefined) => (e ? sec(e) : null);
  const bounds: Record<PhaseId, [number | null, number | null]> = {
    composio: [0, t(earlyEv)],
    search: [t(searchStart), searchStart ? (t(writerEv) ?? t(checkEv) ?? t(doneEv)) : null],
    write: [t(writerEv), writerEv ? (t(checkEv) ?? t(doneEv)) : null],
    check: [t(checkEv), checkEv ? t(doneEv) : null],
    ready: [t(doneEv), null],
  };
  if (!earlyEv && doneEv) bounds.composio[1] = null;
  const phases: PhaseView[] = (Object.keys(PHASE_NAMES) as PhaseId[]).map((id) => {
    const [start, end] = bounds[id];
    let state: PhaseView["state"] = "future";
    if (id === "ready") state = doneEv ? "done" : "future";
    else if (end !== null) state = "done";
    else if (start !== null) state = errorEv ? "failed" : "active";
    // A phase the run skipped (for example no checks after an unfinished answer) is over once the run is done.
    else if (doneEv) state = "done";
    return { id, name: PHASE_NAMES[id], state, start, end, typical: TYPICAL[id] };
  });
  // While the run waits, or when it was cut off while waiting, no phase has started and none failed.
  if (queuedNow || neverStarted) for (const p of phases) p.state = "future";
  // A run that found no such app ends on "Not found", not "Ready".
  const doneData = doneEv?.data as DoneData | undefined;
  if (doneData?.outcome === "provider_not_found") {
    const ready = phases.find((p) => p.id === "ready")!;
    ready.state = "notfound";
    ready.name = "Not found";
  }
  // A run that failed before any phase started (for example an unknown run id) marks the first phase failed.
  if (errorEv && !neverStarted && !phases.some((p) => p.state === "failed") && !doneEv) {
    const firstOpen = phases.find((p) => p.state !== "done" && p.id !== "ready");
    if (firstOpen) firstOpen.state = "failed";
  }

  // ---- Agents
  const agents = new Map<string, AgentView & { stats: Draft }>();
  const order: string[] = [];
  const failedNow = !!errorEv;
  const mk = (id: string, role: string | null, name: string, short: string | null, seq: number): AgentView & { stats: Draft } => {
    const a = { id, role, name, short, state: "wait" as AgentState, start: null, end: null, rows: [], activity: { phrase: "", tool: "globe" as Tool }, counts: null, seq, stats: { searches: 0, pages: new Set<string>() } };
    agents.set(id, a);
    order.push(id);
    return a;
  };
  if (searchStart) {
    if (startedEv && !legacy) {
      for (const n of searcherNames) {
        const k = SEARCHER_NAMES[n];
        mk(n, "Searcher", k?.name ?? n.replace(/-/g, " "), k?.short ?? null, searchStart.seq);
      }
    } else if (startedEv) {
      mk("searchers", null, searcherNames.length > 1 ? `${searcherNames.length} searchers` : "Searchers", null, searchStart.seq);
    } else {
      mk("searchers", null, "Research agent", null, searchStart.seq);
    }
    if (startedEv) mk("writer", null, "Writer", null, searchStart.seq);
    mk("checker", null, "Checker", null, searchStart.seq);
  }
  const searcherIds = order.filter((id) => id !== "writer" && id !== "checker");

  // States from phase boundaries; per-searcher states from agent events.
  for (const a of agents.values()) {
    if (a.id === "writer") {
      a.start = t(writerEv);
      a.end = writerEv ? (t(checkEv) ?? t(endEv)) : null;
    } else if (a.id === "checker") {
      a.start = t(checkEv);
      // The walkthrough starts only after every check is done, so its first event ends the checker.
      const walkStart = checkEv ? events.find((e) => e.seq > checkEv.seq && (e.agent === "walkthrough" || e.kind === "walkthrough")) : undefined;
      a.end = checkEv ? (t(walkStart) ?? t(endEv)) : null;
    } else if (legacy || a.id === "searchers") {
      a.start = t(searchStart);
      a.end = searchStart ? (t(writerEv) ?? t(checkEv) ?? t(endEv)) : null;
    } else {
      const started = events.find((e) => e.kind === "agent" && (e.data as AgentEventData | undefined)?.agent === a.id && (e.data as AgentEventData).state === "started");
      const finished = events.find((e) => e.kind === "agent" && (e.data as AgentEventData | undefined)?.agent === a.id && (e.data as AgentEventData).state === "finished");
      a.start = t(started) ?? t(searchStart);
      a.end = t(finished) ?? t(writerEv) ?? t(checkEv) ?? t(endEv);
    }
    a.state = a.start === null ? "wait" : a.end !== null ? (failedNow && endEv && a.end === t(endEv) && !doneEv ? "failed" : "done") : failedNow ? "failed" : "live";
  }

  // Which agent an event belongs to.
  const writerSeq = writerEv?.seq ?? Infinity;
  const checkSeq = checkEv?.seq ?? Infinity;
  const ownerOf = (e: RunEvent): string | null => {
    if (e.agent && agents.has(e.agent)) return e.agent;
    if (e.agent === "writer" || e.agent === "checker") return agents.has(e.agent) ? e.agent : null;
    if (e.agent) return null;
    if (!searchStart || e.seq < searchStart.seq) return null;
    if (e.seq >= checkSeq) return agents.has("checker") ? "checker" : null;
    if (e.seq >= writerSeq && agents.has("writer")) return "writer";
    if (agents.has("searchers")) return "searchers";
    return null;
  };
  // An untagged warning goes to the agent working at that moment (the newest one), else to the page's notices.
  const liveAt = (e: RunEvent): string | null => {
    const s = sec(e);
    const live = order.filter((id) => {
      const a = agents.get(id)!;
      return a.start !== null && a.start <= s && (a.end === null || s < a.end);
    });
    return live.length ? live[live.length - 1] : null;
  };

  const notices: Row[] = [];
  const notes = events.filter((e) => e.kind === "status" && /^Found \(/.test(e.message)).length;
  const questions = new Set(events.filter((e) => e.kind === "status" && /^Closed \w+ as /.test(e.message)).map((e) => e.message.split(" ")[1])).size;

  const lastRow = (a: AgentView) => a.rows[a.rows.length - 1] as Row | undefined;
  const closeRow = (r: Row | undefined, at: number) => {
    if (r && r.live) {
      r.live = false;
      r.end = at;
    }
  };
  const push = (a: AgentView, r: Omit<Row, "live" | "end"> & { live?: boolean; end?: number | null }) => {
    const row: Row = { live: true, end: null, ...r };
    a.rows.push(row);
    return row;
  };

  // Writer state.
  const writer = agents.get("writer");
  let planRow: Row | null = null;
  let groupRow: Row | null = null;
  let groupLabel: string | null = null;
  // The section lines of the current answer, by label: a section written again in the same answer reuses its line.
  const passGroups = new Map<string, Row>();
  const stepRows = new Map<number, Row>();
  let drafts = 0;
  let sectionsDone = 0;
  let stepsDone = 0;
  let restarts = 0;
  if (writer && writerEv) {
    planRow = push(writer, { id: `w-plan`, seq: writerEv.seq, kind: "plan", icon: "pencil", verb: "Planning the guide", content: `From ${plural(notes, "note", "notes")}${questions ? ` on ${plural(questions, "question", "questions")}` : ""}`, t: sec(writerEv) });
  }
  const endPlan = (at: number) => {
    if (planRow && planRow.live) {
      closeRow(planRow, at);
      planRow.verb = "Planned the guide";
    }
  };
  const endGroup = (at: number) => {
    if (groupRow && groupRow.live) {
      closeRow(groupRow, at);
      groupRow.verb = "Wrote";
      sectionsDone++;
    }
    groupRow = null;
    groupLabel = null;
  };

  // Checker state.
  const checker = agents.get("checker");
  let checkRow: Row | null = null;
  let checksDone = 0;
  const nextCheck = (e: RunEvent, id: string, verb: string, icon: Tool = "check") => {
    if (!checker) return null;
    checkRow = push(checker, { id, seq: e.seq, kind: "check", icon, verb, content: "", t: sec(e) });
    return checkRow;
  };
  const finishCheck = (e: RunEvent, verb: string, content: string, segments?: Row["segments"]) => {
    const r = checkRow;
    if (!r) return;
    closeRow(r, sec(e));
    r.verb = verb;
    r.content = content;
    if (segments) r.segments = segments;
    checksDone++;
    checkRow = null;
  };
  let quotes: FinishedView["quotes"] = null;
  let second: { supported: number; partly: number; not: number } | null = null;
  let repaired = 0;
  let logo: RunModel["logo"] = null;

  for (const e of events) {
    const s = sec(e);
    const owner = ownerOf(e);
    const a = owner ? agents.get(owner) : undefined;

    switch (e.kind) {
      case "logo": {
        const d = e.data as LogoEventData | undefined;
        if (d?.url) logo = { url: d.url, seq: e.seq };
        break;
      }
      case "search": {
        if (!a) break;
        a.stats.searches++;
        const forum = e.message.match(/^Searching (\S+) for:\s*(.*)$/);
        const q = (forum ? forum[2] : e.message.replace(/^Searching:\s*/, "")).replace(/\\"/g, '"');
        closeRow(lastRow(a), s);
        push(a, { id: `e${e.seq}`, seq: e.seq, kind: "search", icon: "globe", verb: forum ? `Searched ${host(forum[1].includes("://") ? forum[1] : `https://${forum[1]}`)}` : "Searched the web", content: q, t: s });
        break;
      }
      case "read": {
        if (!a || !e.url) break;
        a.stats.pages.add(normUrl(e.url));
        const h = host(e.url);
        const title = titleOf(e.url, provider);
        const prev = lastRow(a);
        // The writer re-reads a page in a moment, while it plans: its reads never take over the plan row.
        const again = a.id === "writer";
        if (prev && prev.kind === "read" && prev.url && host(prev.url) === h) {
          if (!prev.titles!.includes(title)) prev.titles!.push(title);
          prev.content = prev.titles!.join(", ");
          if (!again) {
            prev.live = true;
            prev.end = null;
          }
        } else {
          if (!again) closeRow(prev, s);
          push(a, { id: `e${e.seq}`, seq: e.seq, kind: "read", icon: "magnifier", verb: `${again ? "Read again" : "Read"} ${h}`, content: title, titles: [title], url: e.url, t: s, ...(again ? { live: false, end: s } : {}) });
        }
        break;
      }
      case "endpoint": {
        if (!a || !e.url) break;
        if (/^Checking endpoint/.test(e.message)) {
          closeRow(lastRow(a), s);
          push(a, { id: `e${e.seq}`, seq: e.seq, kind: "endpoint", icon: "link", verb: "Checked endpoint", content: e.url, url: e.url, t: s });
        } else {
          const r = [...a.rows].reverse().find((x) => x.kind === "endpoint" && x.url === e.url);
          const status = (e.data as { status?: number } | undefined)?.status;
          if (r && status !== undefined) r.content = `${e.url}, answered ${status}`;
        }
        break;
      }
      case "warning": {
        const target = e.agent ? a : agents.get(liveAt(e) ?? "") ?? undefined;
        const unreadable = e.message.match(/^No readable text: (\S+?)\.?(\s|$)/);
        const row: Row = {
          id: `e${e.seq}`,
          seq: e.seq,
          kind: "warn",
          icon: "warn",
          verb: unreadable ? `Could not read ${host(unreadable[1])}` : "Warning",
          content: unreadable ? titleOf(unreadable[1], provider) : e.message,
          live: false,
          t: s,
          end: s,
          url: unreadable ? unreadable[1] : e.url,
        };
        if (target) {
          // A warning is a moment, not an activity: the row before it keeps going.
          target.rows.push(row);
        } else notices.push(row);
        break;
      }
      case "agent": {
        // States were set above; the finished event closes the searcher's last row.
        const d = e.data as AgentEventData | undefined;
        if (d?.state === "finished" && a) for (const r of a.rows) closeRow(r, s);
        break;
      }
      case "status": {
        if (/^Writing the guide\. /.test(e.message) && writer && writerEv) {
          endPlan(s);
          for (const r of writer.rows) if (r.kind === "read") closeRow(r, s);
        } else if (/^Searcher "[^"]+" tried to finish/.test(e.message) && a) {
          closeRow(lastRow(a), s);
          a.rows.push({ id: `e${e.seq}`, seq: e.seq, kind: "note", icon: "warn", verb: "Sent back", content: e.message.replace(/^Searcher "[^"]+" tried to finish with /, "Tried to finish with ").replace(/; it was sent back\.$/, ""), live: false, t: s, end: s });
        } else if (/^The guide broke \d+ writing rules/.test(e.message) && writer && writerEv && e.seq > writerEv.seq) {
          endGroup(s);
          writer.rows.push({ id: `e${e.seq}`, seq: e.seq, kind: "note", icon: "warn", verb: "Sent back", content: e.message.replace(/^The guide broke (\d+) writing rules.*$/, "$1 writing rules to fix"), live: false, t: s, end: s });
        } else if (/^Logo saved from |^No logo found/.test(e.message)) {
          if (!logo && /^Logo saved/.test(e.message) && statusData?.slug) logo = { url: `/api/logos/${statusData.slug}`, seq: e.seq };
          if (checker && checkEv) {
            if (!checkRow) nextCheck(e, `c-save`, "Saving the guide", "check");
            finishCheck(e, "Saved the guide", /^Logo saved from (\S+)/.test(e.message) ? `Logo from ${host(e.message.replace(/^Logo saved from\s*/, ""))}` : "No logo found on the provider's website");
          }
        }
        break;
      }
      case "draft": {
        if (!writer || !writerEv) break;
        const d = e.data as DraftEventData | undefined;
        if (!d) break;
        drafts++;
        endPlan(s);
        for (const r of writer.rows) if (r.kind === "read") closeRow(r, s);
        if (d.phase === "restart") {
          endGroup(s);
          for (const r of stepRows.values()) closeRow(r, s);
          stepRows.clear();
          restarts++;
          passGroups.clear();
          for (const r of writer.rows) if (r.kind === "section" || r.kind === "step") r.superseded = true;
          // The summary counts the answer that was kept: the one written last.
          sectionsDone = 0;
          stepsDone = 0;
          writer.rows.push({ id: `e${e.seq}`, seq: e.seq, kind: "note", icon: "pencil", verb: "Started again", content: "The rows above belong to the first answer", live: false, t: s, end: s });
          break;
        }
        if (d.key === "steps" && d.step) {
          if (d.phase === "start") {
            endGroup(s);
            stepRows.set(d.step, push(writer, { id: `w${restarts}-s${d.step}`, seq: e.seq, kind: "step", icon: "pencil", verb: "Writing", content: `Step ${d.step}${d.title ? `: ${d.title}` : ""}`, t: s }));
          } else {
            let r = stepRows.get(d.step);
            if (!r) {
              endGroup(s);
              r = push(writer, { id: `w${restarts}-s${d.step}`, seq: e.seq, kind: "step", icon: "pencil", verb: "Writing", content: `Step ${d.step}${d.title ? `: ${d.title}` : ""}`, t: s });
              stepRows.set(d.step, r);
            }
            if (r.live) {
              closeRow(r, s);
              r.verb = "Wrote";
              stepsDone++;
            }
          }
          break;
        }
        if (d.key === "steps") {
          if (d.phase === "start") endGroup(s);
          break;
        }
        // Keys the answer format does not have (the model sometimes adds stray ones) are not parts of the guide.
        if (d.key && /placeholder/i.test(d.key)) break;
        if (d.phase === "start" && d.key) {
          const label = groupOf(d.key);
          if (label !== groupLabel) {
            endGroup(s);
            groupLabel = label;
            // The seq keeps the name unique: a writer may start the same section twice in one answer.
            const again = passGroups.get(label);
            if (again) {
              // Written again in this answer (or a second part under the same label): the line goes back to writing.
              if (!again.live) sectionsDone--;
              again.live = true;
              again.end = null;
              again.verb = "Writing";
              groupRow = again;
            } else {
              groupRow = push(writer, { id: `w${restarts}-${d.key}-${e.seq}`, seq: e.seq, kind: "section", icon: "pencil", verb: "Writing", content: label, t: s });
              passGroups.set(label, groupRow);
            }
          }
        }
        break;
      }
      case "verify": {
        if (!checker) break;
        if (writer && e.seq === checkSeq) {
          endPlan(s);
          endGroup(s);
          for (const r of writer.rows) closeRow(r, s);
          if (drafts === 0 && writingEv) writer.rows.push({ id: "w-all", seq: e.seq, kind: "write", icon: "pencil", verb: "Wrote the guide", content: `from ${plural(notes, "note", "notes")}`, live: false, t: sec(writingEv), end: s });
        }
        const m = e.message;
        if (/^Fetching \d+ cited/.test(m)) {
          if (checkRow) finishCheck(e, (checkRow as Row).verb, "");
          nextCheck(e, `e${e.seq}`, m, "magnifier");
        } else if (/^Checking \d+ quotes/.test(m)) {
          if (checkRow) finishCheck(e, "Fetched", (checkRow as Row).verb.replace(/^Fetching\s*/, ""));
          const n = m.match(/^Checking (\d+)/)![1];
          nextCheck(e, `e${e.seq}`, `Checking ${n} quotes against their pages`, "quote");
        } else if (/^Quote check: /.test(m)) {
          const d = e.data as { found?: number; total?: number; pageNotCheckable?: number } | undefined;
          if (d && typeof d.found === "number" && typeof d.total === "number") quotes = { found: d.found, total: d.total };
          if (!checkRow) nextCheck(e, `e${e.seq}`, "Checking quotes", "quote");
          finishCheck(e, "Checked quotes", m.replace(/^Quote check:\s*/, "").replace(/ found/, " found word for word"));
        } else if (/^Second check: asking/.test(m)) {
          if (checkRow) finishCheck(e, (checkRow as Row).verb, "");
          nextCheck(e, `e${e.seq}`, "Second check: a separate model reads each claim", "check");
        } else if (/^Second check: \d+ supported/.test(m)) {
          const d = e.data as { supported?: number; partlySupported?: number; notSupported?: number } | undefined;
          if (d) second = { supported: d.supported ?? 0, partly: d.partlySupported ?? 0, not: d.notSupported ?? 0 };
          if (!checkRow) nextCheck(e, `e${e.seq}-a`, "Second check", "check");
          finishCheck(e, "Second check", m.replace(/^Second check:\s*/, ""), second ? [
            { text: `${second.supported} supported`, tone: "ok" },
            { text: ", " },
            { text: `${second.partly} partly`, tone: "warn" },
            { text: ", " },
            { text: `${second.not} not supported`, tone: "fail" },
          ] : undefined);
          if (second && second.partly + second.not > 0) nextCheck(e, `e${e.seq}-r`, "Repairing the claims the second check doubted", "pencil");
          else nextCheck(e, `e${e.seq}-r`, "Checking every answer still has evidence", "check");
        } else if (/^Second check skipped/.test(m)) {
          if (!checkRow) nextCheck(e, `e${e.seq}-a`, "Second check", "check");
          finishCheck(e, "Second check", m.replace(/^Second check skipped:\s*/, "Skipped: "));
          nextCheck(e, `e${e.seq}-n`, "Checking every answer still has evidence", "check");
        } else if (/^Repaired \d+ claims/.test(m)) {
          repaired = (e.data as { corrected?: number } | undefined)?.corrected ?? Number(m.match(/^Repaired (\d+)/)![1]);
          if (!checkRow) nextCheck(e, `e${e.seq}-r`, "Repairing claims", "pencil");
          finishCheck(e, `Repaired ${plural(repaired, "claim", "claims")}`, m.replace(/^Repaired \d+ claims?:\s*/, ""));
          nextCheck(e, `e${e.seq}-n`, "Checking every answer still has evidence", "check");
        } else if (/^Answer check/.test(m)) {
          const r = checkRow as Row | null;
          if (r && r.verb.startsWith("Repairing")) {
            finishCheck(e, "Repaired", "No claim needed a new quote or wording");
            nextCheck(e, `e${e.seq}-a`, "Checking every answer still has evidence", "check");
          }
          if (!checkRow) nextCheck(e, `e${e.seq}-a`, "Checking answers", "check");
          finishCheck(e, "Checked answers", m.replace(/^Answer check( problem)?:\s*/, "").replace(/^./, (c) => c.toUpperCase()));
          nextCheck(e, `e${e.seq}-s`, "Saving the guide", "check");
        } else if (/^Text check: /.test(m)) {
          if (!checkRow) nextCheck(e, `e${e.seq}-t`, "Checking the text", "quote");
          finishCheck(e, "Checked the text", m.replace(/^Text check:\s*/, "").replace(/^./, (c) => c.toUpperCase()));
          nextCheck(e, `e${e.seq}-s`, "Saving the guide", "check");
        } else {
          // A verify line this page does not know yet: shown as it is.
          if (checkRow) finishCheck(e, (checkRow as Row).verb, "");
          checker.rows.push({ id: `e${e.seq}`, seq: e.seq, kind: "check", icon: "check", verb: "Checked", content: m, live: false, t: s, end: s });
          checksDone++;
        }
        break;
      }
      default:
        break;
    }
  }

  // Rows end when their agent ends.
  for (const a of agents.values()) {
    if (a.state === "done" || a.state === "failed") for (const r of a.rows) closeRow(r, a.end ?? a.start ?? 0);
  }
  if (writer && writer.state !== "live" && planRow) endPlan(writer.end ?? 0);

  // ---- Activity, counts and summaries
  // A run that found no such app wrote no guide: its writer and checker summaries say what they really did.
  const noApp = doneData?.outcome === "provider_not_found";
  const searchCount = events.filter((e) => e.kind === "search").length;
  const pageCount = new Set(events.filter((e) => e.kind === "read" && e.url).map((e) => normUrl(e.url!))).size;
  for (const a of agents.values()) {
    const lr = [...a.rows].reverse().find((r) => r.live);
    const isSearcher = searcherIds.includes(a.id);
    if (a.state === "wait") {
      a.activity = { phrase: a.id === "writer" ? "Waiting for the searchers" : a.id === "checker" ? (writer ? "Waiting for the writer" : "Waiting for the research") : "Waiting", tool: "globe" };
    } else if (a.state === "live") {
      a.activity = liveActivity(a, lr, notes, isSearcher, !!writingEv);
    } else if (a.state === "failed") {
      a.activity = { phrase: "Stopped by the error", tool: "warn" };
    } else if (isSearcher) {
      a.activity = { phrase: `${plural(a.stats.searches, "search", "searches")}, ${plural(a.stats.pages.size, "page", "pages")}`, tool: "check" };
    } else if (a.id === "writer" && noApp) {
      a.activity = { phrase: "Reported that no app was found", tool: "check" };
    } else if (a.id === "writer") {
      const total = sectionsDone + stepsDone;
      a.activity = { phrase: total ? `${plural(sectionsDone, "section", "sections")}, ${plural(stepsDone, "step", "steps")}` : `Wrote the guide from ${plural(notes, "note", "notes")}`, tool: "check" };
    } else if (noApp && !quotes?.total && !second) {
      a.activity = { phrase: "Nothing to check", tool: "check" };
    } else {
      const parts = [quotes ? plural(quotes.total, "quote", "quotes") : null, second ? `${second.supported + second.partly + second.not} claims checked` : null].filter(Boolean);
      a.activity = { phrase: parts.length ? parts.join(", ") : plural(checksDone, "check", "checks"), tool: "check" };
    }
    if (a.state === "live") {
      if (isSearcher) a.counts = `${plural(a.stats.searches, "search", "searches")}, ${plural(a.stats.pages.size, "page", "pages")}`;
      else if (a.id === "writer") a.counts = drafts ? [sectionsDone ? plural(sectionsDone, "section", "sections") : null, stepsDone ? plural(stepsDone, "step", "steps") : null].filter(Boolean).join(", ") || null : plural(notes, "note", "notes");
      else a.counts = checksDone ? `${plural(checksDone, "check", "checks")} done` : null;
    }
  }

  // ---- Composio card
  let composio: ComposioView = { state: earlyEv ? "none" : endEv || queuedNow ? "none" : "checking" };
  if (earlyEv && early) composio = composioCard(earlyEv, early, provider);

  // ---- End states
  let finished: FinishedView | null = null;
  if (doneEv) {
    const d = doneEv.data as DoneData | undefined;
    const outcome: FinishedView["outcome"] = d?.outcome === "provider_not_found" ? "not_found" : d?.status === "incomplete" ? "incomplete" : d?.status === "no_oauth" ? "no_oauth" : "ready";
    finished = {
      seq: doneEv.seq,
      outcome,
      message: doneEv.message,
      slug: d?.slug ?? (statusData?.slug as string | undefined) ?? null,
      took: sec(doneEv),
      agents: [...agents.values()].filter((a) => a.start !== null).length,
      searches: searchCount,
      pages: pageCount,
      quotes,
      checked: second ? { ...second, repaired } : null,
    };
  }
  let failed: FailedView | null = null;
  if (errorEv && !doneEv) {
    failed = {
      seq: errorEv.seq,
      message: neverStarted ? "The server restarted before this guide's turn came. Nothing was charged. Search for the app again to start it." : errorEv.message.replace(/^The run failed:\s*/, ""),
      notFound: errorEv.message === "No run with this id.",
      interrupted: /interrupted before it finished/.test(errorEv.message),
      neverStarted,
      took: Math.max(sec(errorEv), last ? sec(last) : 0, ...events.map(sec)),
    };
  }

  const startEpochMs = first ? Date.parse(first.at) - first.elapsedMs : null;
  return {
    provider,
    startEpochMs: Number.isFinite(startEpochMs) ? startEpochMs : null,
    lastT: events.reduce((m, e) => Math.max(m, sec(e)), 0),
    lastSeq: last?.seq ?? 0,
    logo,
    composio,
    phases,
    waiting: !!queuedNow,
    queueAhead: queuedNow ? (Number.isFinite(Number(queuedNow.data?.ahead)) ? Math.max(0, Math.trunc(Number(queuedNow.data?.ahead))) : 0) : null,
    headerRight: !queuedNow && !neverStarted,
    starting: { shown: !searchStart && !endEv, text: queuedNow ? queuedNow.message : `Starting ${DEFAULT_SEARCHERS} searchers` },
    agents: order.map((id) => {
      const { stats: _s, ...a } = agents.get(id)!;
      return a;
    }),
    notices,
    finished,
    failed,
    legacy,
  };
}

function liveActivity(a: AgentView, r: Row | undefined, notes: number, isSearcher: boolean, writing: boolean): Activity {
  if (!r) {
    if (a.id === "writer") return { phrase: `${writing ? "Writing" : "Planning"} the guide from ${plural(notes, "note", "notes")}`, tool: "pencil" };
    if (a.id === "checker") return { phrase: "Checking the claims", tool: "check" };
    return { phrase: isSearcher ? "Starting" : "Starting", tool: "globe" };
  }
  switch (r.kind) {
    case "search":
      return { phrase: r.verb.startsWith("Searched the web") ? "Searching the web" : r.verb.replace(/^Searched/, "Searching"), tool: "globe" };
    case "read":
      return { phrase: `${a.id === "writer" ? "Reading again" : "Reading"} ${r.url ? host(r.url) : ""}`.trim(), tool: "magnifier" };
    case "endpoint":
      return { phrase: "Checking an endpoint", tool: "magnifier" };
    case "plan":
      return { phrase: `Planning the guide from ${plural(notes, "note", "notes")}`, tool: "pencil" };
    case "section":
      return { phrase: `Writing ${lowerFirst(r.content)}`, tool: "pencil" };
    case "step":
      return { phrase: `Writing ${r.content}`, tool: "pencil" };
    case "check": {
      const v = r.verb;
      if (/quotes/.test(v)) return { phrase: "Checking quotes against their pages", tool: "quote" };
      if (/^Second check/.test(v)) return { phrase: "A second model is checking the claims", tool: "check" };
      if (/^Repairing/.test(v)) return { phrase: "Repairing doubted claims", tool: "pencil" };
      if (/answer/.test(v)) return { phrase: "Checking answers", tool: "check" };
      if (/^Fetching/.test(v)) return { phrase: "Fetching cited pages", tool: "magnifier" };
      if (/^Saving/.test(v)) return { phrase: "Saving the guide", tool: "check" };
      return { phrase: v, tool: "check" };
    }
    default:
      return { phrase: a.id === "writer" ? `Writing the guide from ${plural(notes, "note", "notes")}` : "Working", tool: "pencil" };
  }
}

function composioCard(e: RunEvent, d: EarlyAnswerData, provider: string): ComposioView {
  const p = provider;
  const t = d.composioToolkit?.name ?? p;
  // Runs before 13 December 2026 have no support kind: their heading comes from the shared app answer alone.
  const heading =
    d.composioSupport === "self_registers"
      ? `Composio connects ${p} through ${t}, with no app to make`
      : d.composioSupport === "api_key"
        ? `Composio connects ${p} with an API key, not OAuth`
        : d.composioSupport === "other_login"
          ? `Composio connects ${p} with ${loginWords(d.composioToolkit?.auth ?? [])}`
          : d.composioManagedOAuth === "yes"
            ? `Composio already has a shared ${p} app`
            : d.composioManagedOAuth === "no"
              ? d.composioToolkitUrl
                ? `Composio has no shared ${p} app, so you need your own`
                : `Composio cannot connect ${p} yet`
              : `Whether Composio has a shared ${p} app could not be checked`;
  let body = e.message.replace(/\s*Developer (console|docs):.*$/, "").trim();
  // The first sentence often says what the heading already says.
  const firstEnd = body.search(/[.!?](\s|$)/);
  if (firstEnd > 0 && /^(Composio has|Composio connects|Composio's list of OAuth apps (has no|does not)|Not to start\.)/.test(body)) {
    const rest = body.slice(firstEnd + 1).trim();
    if (rest) body = rest;
  }
  const links: { label: string; href: string }[] = [];
  if (safeUrl(d.composioToolkitUrl)) links.push({ label: `Composio's ${p} page`, href: safeUrl(d.composioToolkitUrl)! });
  else if (safeUrl(d.composioToolkit?.url)) links.push({ label: `Composio's ${t} page`, href: safeUrl(d.composioToolkit?.url)! });
  if (safeUrl(d.developerConsoleUrl)) links.push({ label: `${p} developer console`, href: safeUrl(d.developerConsoleUrl)! });
  if (safeUrl(d.developerDocsUrl)) links.push({ label: `${p} developer docs`, href: safeUrl(d.developerDocsUrl)! });
  return { state: "answered", seq: e.seq, heading, body, links };
}

/** The events of a run as they were at `seconds` into it (for replays). */
export function eventsUntil(events: RunEvent[], seconds: number): RunEvent[] {
  return events.filter((e) => sec(e) <= seconds);
}
