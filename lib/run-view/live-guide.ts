/**
 * What each section of the guide shows on the run page while the guide is researched, written, checked and walked
 * through. Pure: derived from the run's events only, so a replay and a live run show the same thing.
 *
 * Decisions by Aryan on 12 December 2026 (loop 167): sections fill one at a time as the writer finishes them, marked
 * "Not checked yet"; when the writer is sent back, the sections it wrote show "Rewriting"; all sections are confirmed
 * at once when the check ends (a short "Checked" flash, then nothing); the Composio section appears when its check
 * returns, with no marks; the walkthrough agent shows its work in Steps and in Alternate methods.
 */
import type { DraftEventData, RunEvent } from "../guide/schema";
import { methodTitle, primaryName } from "../guide/walkthrough";

export type SectionId = "facts" | "overview" | "composio" | "prerequisites" | "steps" | "otherWays" | "blockers" | "contacts" | "unknowns" | "sources";

/**
 * hidden: not shown at all. research / waiting: a placeholder with the agent working on it (or waiting).
 * writing: the writer is writing it. written: written, not checked yet. rewriting: the writer was sent back.
 * checked: the check just ended (a short flash). final: shown as on the guide page.
 * stopped: the run ended with an error before this section was written (a still grey line, no robot).
 */
export type LiveState = "hidden" | "research" | "waiting" | "writing" | "written" | "rewriting" | "checked" | "final" | "stopped";

/** The tool the agent robot holds (components/run/Robot.tsx). */
export type LiveTool = "globe" | "search" | "pencil" | "check";

export type LiveSectionView = {
  state: LiveState;
  /** The agent line under the section's heading, or null. */
  line: string | null;
  tool: LiveTool;
  /** The line is a wait, not work: the robot sits still and faded. */
  idle: boolean;
  /** The line is grey: the agent works on the guide but not yet on this section (the robot still works). */
  quiet?: boolean;
  /** Nothing is at work (the run waits for a free slot, or it stopped): no shimmer and no moving robot. */
  still?: boolean;
};

export type LiveGuide = {
  sections: Record<SectionId, LiveSectionView>;
  /** Titles of the steps written so far in the writer's current answer; null once the guide is checked. */
  stepsWritten: string[] | null;
  /** The check ended: the guide is saved and its link works. */
  checked: boolean;
  /** The run finished with a guide. */
  done: boolean;
  /** The run ended with an error (no "done" event). */
  failed: boolean;
  /** The run waits for a free slot: only queue events so far. */
  queued: boolean;
  /** The text the writer has finished so far in its current answer, as sent with its draft events (unchecked shapes). */
  text: DraftText;
};

/** Finished field values from the writer's draft events; steps in order of their number, the latest value of each. */
/** otherWays: runs before 12 December 2026; newer runs write alternateMethods. */
export type DraftText = { overview?: unknown; beforeYouStart?: unknown; otherWays?: unknown; alternateMethods?: unknown; blockers?: unknown; couldNotVerify?: unknown; steps: unknown[] };

const TEXT_FIELDS = new Set(["overview", "beforeYouStart", "otherWays", "alternateMethods", "blockers", "couldNotVerify"]);

/**
 * The writer's answer fields behind each section. Who to contact has none: its text exists only in the checked guide.
 * Alternate methods: alternateMethods since 12 December 2026, otherWays in older run logs.
 */
const KEYS: Partial<Record<SectionId, string[]>> = {
  overview: ["overview"],
  prerequisites: ["beforeYouStart"],
  steps: ["steps"],
  otherWays: ["alternateMethods", "otherWays"],
  blockers: ["blockers"],
  unknowns: ["couldNotVerify"],
};

/** The searcher whose questions feed each section most (lib/agent/searcher.ts SEARCH_GROUPS). */
const SEARCHER: Partial<Record<SectionId, string>> = {
  prerequisites: "app",
  steps: "app",
  blockers: "review",
  contacts: "review",
  otherWays: "cost-and-alternate-methods",
  facts: "reports",
};

const SEARCHER_LABEL: Record<string, string> = { app: "app", review: "review", reports: "reports", "cost-and-alternate-methods": "cost and alternate methods", "cost-and-other-ways": "cost and other ways" };

/** "Searching: x y z" → 'searching "x y z"'; "Read https://a.b/c/d" → "reading a.b/c/d". */
function workLine(e: RunEvent): string {
  const m = e.message.trim();
  const search = /^Search(?:ing|ed)?:\s*(.+)$/i.exec(m);
  if (search) return `searching "${search[1].slice(0, 70)}"`;
  const url = e.url ?? /https?:\/\/\S+/.exec(m)?.[0] ?? null;
  if (url) {
    try {
      const u = new URL(url);
      const path = u.pathname.replace(/\/$/, "");
      return `reading ${u.host.replace(/^www\./, "")}${path.length > 40 ? path.slice(0, 40) + "..." : path}`;
    } catch {
      /* fall through */
    }
  }
  return m.charAt(0).toLowerCase() + m.slice(1, 80);
}

const view = (state: LiveState, line: string | null = null, tool: LiveTool = "pencil", idle = false, quiet = false): LiveSectionView => ({ state, line, tool, idle, quiet });

export function deriveLiveGuide(events: RunEvent[]): LiveGuide {
  const searchers = new Map<string, { live: boolean; last: string | null }>();
  let writerStarted = false;
  let sentBackSeq = -1;
  let checking = false;
  let checked = false;
  let done = false;
  let composio = false;
  let walkMethod: string | null = null;
  let walkLive = false;
  let failed = false;
  // A run waits in the queue while its only events are the queue's status events (model.ts isQueueEvent).
  const queued = events.length > 0 && events.every((e) => e.kind === "status" && e.data?.queued === true);
  // Per writer field: started and finished in the current answer (a restart clears both).
  let started = new Set<string>();
  let finished = new Set<string>();
  // Fields finished before the writer was sent back, until they are written again.
  let before = new Set<string>();
  let steps: string[] = [];
  let writingStep: string | null = null;
  // The writer's finished values in its current answer (a restart clears them).
  let fields: Record<string, unknown> = {};
  let stepValues = new Map<number, unknown>();

  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.kind === "early_answer") composio = true;
    if (e.kind === "agent" && e.agent) {
      const st = (e.data as { state?: string } | undefined)?.state;
      searchers.set(e.agent, { live: st === "started", last: searchers.get(e.agent)?.last ?? null });
    }
    if ((e.kind === "search" || e.kind === "read") && e.agent && searchers.has(e.agent)) searchers.get(e.agent)!.last = workLine(e);
    if (e.agent === "writer") writerStarted = true;
    if (e.kind === "status" && /sent back/i.test(e.message)) {
      sentBackSeq = e.seq;
      before = new Set(finished);
    }
    if (e.kind === "draft") {
      writerStarted = true;
      const d = (e.data ?? {}) as DraftEventData;
      if (d.phase === "restart") {
        started = new Set();
        finished = new Set();
        steps = [];
        writingStep = null;
        fields = {};
        stepValues = new Map();
      } else if (d.key === "steps" && d.step !== undefined) {
        if (d.phase === "start") writingStep = `step ${d.step}: ${d.title ?? ""}`.trim();
        else {
          if (d.value !== undefined) stepValues.set(d.step, d.value);
          if (d.title) {
            steps = [...steps.filter((t) => t !== d.title), d.title];
            writingStep = null;
          }
        }
      } else if (d.key) {
        if (d.phase === "done" && d.value !== undefined && TEXT_FIELDS.has(d.key)) fields[d.key] = d.value;
        if (d.phase === "start") {
          started.add(d.key);
          if (d.key === "steps") {
            steps = [];
            stepValues = new Map();
          }
        } else if (d.phase === "done") {
          finished.add(d.key);
          before.delete(d.key);
        }
      }
    }
    if (e.kind === "verify") checking = true;
    if (e.agent === "walkthrough" || e.kind === "walkthrough") {
      checked = true;
      walkLive = true;
      const d = e.data as { method?: string; player?: string; type?: string } | undefined;
      const m = d?.method ?? d?.player ?? null;
      if (m) walkMethod = m;
      if (d?.type === "done") walkLive = false;
    }
    if (e.kind === "error") {
      failed = true;
      walkLive = false;
    }
    if (e.kind === "done") {
      done = (e.data as { outcome?: string } | undefined)?.outcome !== "provider_not_found";
      checked = true;
      walkLive = false;
    }
  }
  const searchersDone = searchers.size > 0 && [...searchers.values()].every((s) => !s.live);
  const rewriting = sentBackSeq >= 0 && !checking;

  const one = (id: SectionId): LiveSectionView => {
    if (done) return view("final");
    if (queued) return id === "composio" ? view("hidden") : { ...view("waiting", "Waiting to start", "pencil", true), still: true };
    if (failed) {
      // The check had ended: the guide was saved and checked, so it shows as on the guide page.
      if (checked) return view("final");
      if (id === "composio") return composio ? view("final") : view("hidden");
      const keys = KEYS[id] ?? [];
      // What the writer finished keeps its text, not checked. Steps written so far are kept too.
      if (keys.some((k) => finished.has(k)) || (id === "steps" && stepValues.size > 0)) return { ...view("written"), still: true };
      return { ...view("stopped", "The run stopped before this section", "pencil", true), still: true };
    }
    if (id === "composio") return composio ? view("final") : view("hidden");
    if (checked) {
      if (walkLive && id === "steps") return { ...view("checked", walkMethod ? `Walkthrough agent: trying ${methodTitle(primaryName(walkMethod)).toLowerCase()}` : "Walkthrough agent: trying the steps", "globe") };
      // While the walkthrough agent works, both sections it touches show it working (Aryan, 12 December 2026).
      if (walkLive && id === "otherWays") return view("checked", "Walkthrough agent: tries the alternate methods too", "globe");
      return view("checked");
    }
    const keys = KEYS[id];
    if (keys) {
      const any = (set: Set<string>) => keys.some((k) => set.has(k));
      // The steps come back one by one while they are rewritten, so they show as being written, not as a wait.
      if (id === "steps" && any(started) && !any(finished)) return view("writing", writingStep ? `Writer: writing ${writingStep}` : "Writer: writing the steps");
      if (rewriting && any(before)) return view("rewriting", "Writer: rewriting this section");
      if (any(finished)) return view("written");
      if (any(started)) return view("writing", id === "steps" ? (writingStep ? `Writer: writing ${writingStep}` : "Writer: writing the steps") : "Writer: writing this section");
    }
    // A section waiting for an agent that is at work shows that agent working: the writer while it writes, the checker
    // while it checks (Aryan, 12 December 2026). It waits still only before that agent starts.
    // Its text is grey, as the agent is not on this section yet (Aryan, 12 December 2026).
    if (writerStarted) {
      if (keys) return checking ? view("waiting", "Waiting for the writer", "pencil", true) : view("waiting", "Writing", "pencil", false, true);
      return checking ? view("waiting", "Checking", "check", false, true) : view("waiting", "Waiting for the checker", "pencil", true);
    }
    const who = SEARCHER[id];
    const s = who ? searchers.get(who) : undefined;
    if (s?.live) return view("research", `Searcher ${SEARCHER_LABEL[who!] ?? who}: ${s.last ?? "starting"}`, "search");
    if (searchersDone) return view("waiting", "Waiting for the writer", "pencil", true);
    return view("waiting", "Waiting for the research", "search", true);
  };

  const ids: SectionId[] = ["facts", "overview", "composio", "prerequisites", "steps", "otherWays", "blockers", "contacts", "unknowns", "sources"];
  return {
    sections: Object.fromEntries(ids.map((id) => [id, one(id)])) as Record<SectionId, LiveSectionView>,
    stepsWritten: checked ? null : steps,
    checked,
    done,
    failed,
    queued,
    text: { ...fields, steps: [...stepValues.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v) },
  };
}
