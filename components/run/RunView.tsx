"use client";
/**
 * The run page: a guide being researched, written and checked, shown live.
 *
 * Events come from the server-sent event stream (or, in development only, from a replay of a saved run). The page's
 * model is derived from the events by a pure function (lib/run-view/model.ts). Components keep their elements across
 * updates: rows are keyed by the event that made them, and timers, phase fills and robots are moved by one shared
 * clock (clock.ts) without re-rendering. Anything that was already there when the page opened appears without an
 * entrance animation.
 */
import "./run.css";
import "./live.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { EVENT_KINDS, type RunEvent } from "@/lib/guide/schema";
import { inputNote, otherScriptName } from "@/lib/guide/outcome";
import { deriveRunModel, fmt, minutesLeft, sec, type Activity, type AgentView, type FailedView, type FinishedView, type PhaseView, type Row, type RunModel } from "@/lib/run-view/model";
import { currentRunTime, onTick, reducedMotion, setText, setTimeSource } from "./clock";
import { BIG, DOUBLE, DROP, Robot, bindBot, botFrame, botTool, type BotState } from "./Robot";
import { Chevron, ClockIcon, ComposioMark, Mark, RowIcon } from "./RunIcons";
import { BurstLink } from "./ClickBurst";
import { QueueChip } from "./QueueChip";
import { NotFoundCard } from "./NoResultCard";
import { noResultOf, runSentence, shownName, type NoResultData } from "@/lib/guide/no-result";
import type { Guide } from "@/lib/guide/schema";
import { requestRun } from "@/lib/ui/start-run";
import { PLAYERS, agentVerifiedSteps, methodStatuses, type MethodStatus, type Walkthrough } from "@/lib/guide/walkthrough";
import { deriveWalkView, doneWalkthrough, withWalkPhase, type StepInfo } from "@/lib/run-view/walkthrough";
import { deriveLiveGuide } from "@/lib/run-view/live-guide";
import { WalkthroughBody } from "./WalkthroughPlayers";
import LiveBot from "./LiveBot";
import LiveGuidePane from "./LiveGuidePane";
import { CostButton, CostDialog, useRunCost } from "./CostReceipt";
import type { WalkView as WalkViewModel } from "@/lib/run-view/walkthrough";

export type ReplayOptions = { events: RunEvent[]; from: number; speed: number; pause: boolean };

/** What the page knows of the guide for the walkthrough row. */
export type WalkInput = {
  /** The guide's address name, for screenshots and for fetching its steps once a live walkthrough is done. */
  slug: string | null;
  /** The guide's steps, when the run has finished (a live run's guide on disk may be an older one). */
  steps: StepInfo[] | null;
  /** The guide's saved walkthrough, shown when the run's own events have none. */
  saved: Walkthrough | null;
  /** How many steps agentVerifiedSteps(guide) returns, for a finished run. */
  verifiedCount?: number | null;
  /** methodStatuses(guide), for a finished run: each method's one status. */
  statuses?: MethodStatus[] | null;
  /** True when this live run will have a walkthrough: its row is there from the start, waiting. */
  expected?: boolean;
  /** guide.walkthrough.videos, for a finished run: each browser method's video (unknown-typed: may not be in the schema yet). */
  videos?: unknown;
  /** guide.registration.method, for a finished run: the method code's registration request belongs to (null: none named). */
  codeMethod?: string | null;
};

type Props = {
  runId: string;
  input: string | null;
  /** Events already stored when the page was rendered. */
  initialEvents: RunEvent[];
  /** For a run that found no such app: what its saved record adds (near matches, what to check). */
  result?: NoResultData | null;
  /** Development only: play a saved run on its recorded timing. */
  replay?: ReplayOptions | null;
  walk?: WalkInput | null;
  /** Whether the run sidebar starts open. The guide page always opens it; minimized, it shows only its rail. */
  startOpen?: boolean;
  /** The finished guide of this run, read by the server, so the page never shows the draft first. */
  savedGuide?: Guide | null;
};

const isEnd = (e: RunEvent) => e.kind === "done" || e.kind === "error";
const maxSeq = (es: RunEvent[]) => es.reduce((m, e) => Math.max(m, e.seq), 0);
/** An old run (no agent tags) is known from its stored events; a run that has not searched yet is not old. */
function legacyOf(events: RunEvent[]): boolean | undefined {
  const work = events.some((e) => e.kind === "search" || e.kind === "read");
  if (!work) return undefined;
  return !events.some((e) => e.kind === "agent" || !!e.agent);
}

export default function RunView({ runId, input, initialEvents, result: initialResult = null, replay, walk = null, startOpen = true, savedGuide = null }: Props) {
  const startEvents = useMemo(() => (replay ? replay.events.filter((e) => sec(e) <= replay.from && e.data?.queued !== true) : initialEvents), [replay, initialEvents]);
  const [events, setEvents] = useState<RunEvent[]>(startEvents);
  const [reconnecting, setReconnecting] = useState(false);
  // Everything at or below this event was there when the page opened: it appears without entrance animations.
  const [loadedSeq] = useState(() => maxSeq(startEvents));
  const legacy = useMemo(() => legacyOf(replay ? replay.events : initialEvents), [replay, initialEvents]);
  const model = useMemo(() => deriveRunModel(events, { input, legacy }), [events, input, legacy]);
  const ended = !!(model.finished || model.failed);

  // ---- Events: the live stream, or the development replay.
  useEffect(() => {
    if (replay) return;
    if (initialEvents.some(isEnd)) return;
    // The stream first replays every past event; messages are applied once per frame, so a burst is one update.
    let buffer: RunEvent[] = [];
    let raf = 0;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let ended = false;
    const flush = () => {
      raf = 0;
      const batch = buffer;
      buffer = [];
      setEvents((prev) => {
        const have = new Set(prev.map((p) => p.seq));
        const add = batch.filter((e) => !have.has(e.seq) && have.add(e.seq));
        return add.length ? [...prev, ...add] : prev;
      });
    };
    const onMsg = (m: MessageEvent) => {
      try {
        const e = JSON.parse(m.data) as RunEvent;
        tries = 0;
        setReconnecting(false);
        buffer.push(e);
        if (!raf) raf = requestAnimationFrame(flush);
        if (isEnd(e)) {
          ended = true;
          es?.close();
        }
      } catch {
        /* a malformed message is skipped */
      }
    };
    // An error answer (for example a 500) closes an EventSource for good, and the browser does not try again. Without a
    // new one the page froze on its last state while the clock kept counting, as if an agent were still at work. So
    // until the run's last event arrives, a closed stream is opened again after a pause: 2 s, then 5 s, then every
    // 10 s. The new stream replays every past event; events already shown are skipped by their seq.
    const connect = () => {
      const s = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
      es = s;
      for (const k of EVENT_KINDS) s.addEventListener(k, onMsg);
      s.onerror = () => {
        if (ended) return;
        setReconnecting(true);
        // While the stream is CONNECTING the browser tries again by itself; once CLOSED, only a new stream will.
        if (s.readyState === EventSource.CLOSED && !retry) {
          s.close();
          const wait = tries === 0 ? 2000 : tries === 1 ? 5000 : 10000;
          tries++;
          retry = setTimeout(() => {
            retry = undefined;
            if (!ended) connect();
          }, wait);
        }
      };
      s.onopen = () => setReconnecting(false);
    };
    connect();
    return () => {
      ended = true;
      es?.close();
      clearTimeout(retry);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [runId, replay, initialEvents]);

  const replayStart = useRef(0);
  useEffect(() => {
    if (!replay) return;
    replayStart.current = performance.now();
    // Events marked as waiting are left out, so a replay does not stall on the waiting time.
    const all = replay.events.filter((e) => e.data?.queued !== true).sort((a, b) => a.seq - b.seq);
    const replayT = () => (replay.pause ? replay.from : replay.from + ((performance.now() - replayStart.current) / 1000) * replay.speed);
    setTimeSource(replayT);
    if (replay.pause) return;
    let i = all.findIndex((e) => sec(e) > replay.from);
    if (i < 0) return;
    const id = setInterval(() => {
      const T = replayT();
      const batch: RunEvent[] = [];
      while (i < all.length && sec(all[i]) <= T) batch.push(all[i++]);
      if (batch.length) setEvents((prev) => [...prev, ...batch]);
      if (i >= all.length) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, [replay]);

  // ---- Run time for the shared clock.
  const timeRef = useRef({ start: model.startEpochMs, lastT: model.lastT, endT: null as number | null, frozen: false });
  timeRef.current = { start: model.startEpochMs, lastT: model.lastT, endT: model.finished?.took ?? model.failed?.took ?? null, frozen: reconnecting };
  useEffect(() => {
    if (replay) return;
    setTimeSource(() => {
      const r = timeRef.current;
      if (r.endT !== null) return r.endT;
      if (r.start === null) return 0;
      // While the page has lost the stream it does not know the run is still going: the clock holds at the last event.
      if (r.frozen) return r.lastT;
      return Math.max(r.lastT, (Date.now() - r.start) / 1000);
    });
  }, [replay]);

  // ---- Drawers open and close only when the user clicks.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const note = inputNote(input, model.provider);
  const fresh = (seq: number) => seq > loadedSeq;

  // A run that ends "not found" while the page is open: its saved record has the near matches and what to check.
  // The card waits for it (a local read), so it arrives once, whole.
  const notFoundSlug = model.finished?.outcome === "not_found" ? model.finished.slug : null;
  const [result, setResult] = useState<NoResultData | null>(initialResult);
  const [resultTried, setResultTried] = useState(!!initialResult);
  useEffect(() => {
    if (!notFoundSlug || result || resultTried) return;
    let stop = false;
    const give = setTimeout(() => !stop && setResultTried(true), 2500);
    fetch(`/api/guides/${encodeURIComponent(notFoundSlug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((g: Guide | null) => {
        if (stop) return;
        if (g) setResult(noResultOf(g));
        setResultTried(true);
      })
      .catch(() => !stop && setResultTried(true));
    return () => {
      stop = true;
      clearTimeout(give);
    };
  }, [notFoundSlug, result, resultTried]);
  const f = model.finished;

  // ---- Walkthrough agent: from this run's events, else from the guide's saved walkthrough.
  const [walkSteps, setWalkSteps] = useState<StepInfo[] | null>(walk?.steps ?? null);
  const [walkVerified, setWalkVerified] = useState<number | null>(walk?.verifiedCount ?? null);
  const [walkStatuses, setWalkStatuses] = useState<MethodStatus[] | null>(walk?.statuses ?? null);
  const [walkVideos, setWalkVideos] = useState<unknown>(walk?.videos ?? null);
  // undefined until the guide is known: the method named on the register_app call is used until then.
  const [walkCodeMethod, setWalkCodeMethod] = useState<string | null | undefined>(walk?.codeMethod);
  const runEnded = model.finished ? "done" : model.failed ? "error" : null;
  // The methods the guide plans, known before the walkthrough starts: its own steps, then its alternate methods from
  // the writer's draft (or the saved guide). Each shows as a waiting card until it starts (Aryan, 13 December 2026).
  const walkPlanned = useMemo(() => {
    const fromDraft = deriveLiveGuide(events).text.alternateMethods;
    const list = (savedGuide?.alternateMethods ?? (Array.isArray(fromDraft) ? fromDraft : [])) as { name?: unknown }[];
    const names = list.map((m) => (typeof m?.name === "string" ? m.name.trim() : "")).filter(Boolean);
    return [PLAYERS.primary as string, ...names];
  }, [events, savedGuide]);
  const walkView = useMemo(
    () => deriveWalkView(events, { saved: walk?.saved ?? null, steps: walkSteps, verifiedCount: walkVerified, statuses: walkStatuses, runEnded, expected: !!walk?.expected, videos: walkVideos, codeMethod: walkCodeMethod, planned: walkPlanned }),
    [events, walk, walkSteps, walkVerified, walkStatuses, runEnded, walkVideos, walkCodeMethod, walkPlanned],
  );
  // The guide's address name for screenshots: from the page, else the run's first status event (a live run started from
  // the search may not know it when the page loads), else the finished run.
  const statusSlug = useMemo(() => {
    for (const e of events) {
      const s = e.kind === "status" ? (e.data as { slug?: unknown } | undefined)?.slug : undefined;
      if (typeof s === "string" && s) return s;
    }
    return null;
  }, [events]);
  const walkSlug = walk?.slug ?? statusSlug ?? f?.slug ?? null;
  // A walkthrough that finishes while the page is open: the guide is read once to attach its frames to the guide's
  // steps and to give each method its status (methodStatuses). The guide is saved only after the walkthrough, so if the
  // one read then is an older run's, it is read again when the run finishes.
  const walkAttached = !!walkView?.attached;
  const walkRead = !walkAttached || !walkSlug || (walkSteps && walkStatuses) ? null : runEnded === "done" ? "end" : "walk";
  const walkReadDone = useRef<string | null>(null);
  useEffect(() => {
    if (!walkRead || !walkSlug || walkReadDone.current === walkRead) return;
    walkReadDone.current = walkRead;
    let stop = false;
    fetch(`/api/guides/${encodeURIComponent(walkSlug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((g: Guide | null) => {
        if (stop || !g) return;
        if (g.steps) {
          setWalkVerified(agentVerifiedSteps(g).length);
          setWalkSteps(g.steps.map(({ title, url, stage, sessionCode }) => ({ title, url, stage, sessionCode })));
        }
        // The statuses need this run's guide (its create-by-code result): an older guide gives none.
        if (g.runId === runId || walkRead === "end") {
          setWalkStatuses(methodStatuses({ registration: g.registration ?? null, walkthrough: doneWalkthrough(events) ?? g.walkthrough ?? null }));
          setWalkCodeMethod(g.registration?.method ?? null);
          // The methods' videos, when the saved guide has them (the field may not be in the schema yet).
          const videos = (g.walkthrough as { videos?: unknown } | undefined)?.videos;
          if (videos) setWalkVideos(videos);
        }
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
    // `events` is read once, when the guide arrives: a new event must not read the guide again.
  }, [walkRead, walkSlug, runId]);
  const phases = useMemo(() => withWalkPhase(model.phases, walkView), [model.phases, walkView]);

  // The walkthrough agent starts while the page is open: its row opens and scrolls into view, once per run. After that
  // the viewer is left alone. The row may only appear with a later event, so the scroll waits for it.
  const walkStartSeq = useMemo(() => {
    const starts = events.filter((e) => e.agent === "walkthrough" && (e.kind === "status" || e.kind === "walkthrough")).map((e) => e.seq);
    return starts.length ? Math.min(...starts) : null;
  }, [events]);
  const walkAutoOpened = useRef(false);
  const walkScrollPending = useRef(false);
  useEffect(() => {
    if (walkAutoOpened.current || walkStartSeq === null || walkStartSeq <= loadedSeq) return;
    walkAutoOpened.current = true;
    walkScrollPending.current = true;
    setOpen((o) => ({ ...o, walkthrough: true }));
  }, [walkStartSeq, loadedSeq]);
  // Bring the row to the top of the screen. A smooth scroll can be cut short while the live page is busy, so it is
  // checked again on the next renders (the clock renders every second) for up to five seconds, and the last try jumps.
  const walkScrollTries = useRef(0);
  const walkScrollAt = useRef(0);
  useEffect(() => {
    if (!walkScrollPending.current) return;
    const row = document.getElementById("rp-db-walkthrough")?.closest(".rp-drawer");
    if (!row) return;
    // In the two-pane layout the row is in the run column, which scrolls on its own: scroll that, not the page.
    const column = row.closest(".rl-run-body");
    if (column instanceof HTMLElement) {
      walkScrollPending.current = false;
      column.scrollTo({ top: Math.max(0, (row as HTMLElement).offsetTop - column.offsetTop - 8), behavior: reducedMotion() ? "auto" : "smooth" });
      return;
    }
    const top = row.getBoundingClientRect().top;
    if (top >= 0 && top < window.innerHeight * 0.5) {
      walkScrollPending.current = false;
      return;
    }
    const now = Date.now();
    if (now - walkScrollAt.current < 900) return;
    walkScrollAt.current = now;
    walkScrollTries.current += 1;
    const last = walkScrollTries.current >= 5;
    if (last) walkScrollPending.current = false;
    window.scrollTo({ top: Math.max(0, top + window.scrollY - 16), behavior: last || reducedMotion() ? "auto" : "smooth" });
  });

  // The run finishes with a guide while the page is open: a small toast says so. Not shown for a run already finished.
  // Two notes (Aryan, 12 December 2026): when the check ends, "Guide is ready" with the walkthrough agent at work; when
  // the run is done, "Guide is ready" alone.
  // Neither is shown for a moment that had already passed when the page opened.
  const [toast, setToast] = useState<null | { title: string; note: string | null; agent: "live" | "done" | null }>(null);
  const toastShown = useRef<{ checked: boolean; done: boolean }>({ checked: false, done: false });
  const walkStartFresh = walkStartSeq !== null && fresh(walkStartSeq);
  useEffect(() => {
    if (!walkStartFresh || toastShown.current.checked) return;
    toastShown.current.checked = true;
    setToast({ title: "Guide is ready", note: "Walkthrough agent is trying the guide. We'll update it when it's done.", agent: "live" });
  }, [walkStartFresh]);
  const toastFor = f && f.outcome === "ready" && f.slug && fresh(f.seq) ? f.seq : null;
  useEffect(() => {
    if (toastFor === null || toastShown.current.done) return;
    toastShown.current.done = true;
    setToast({ title: "Guide is ready", note: null, agent: null });
  }, [toastFor]);

  // ---- The guide is ready: the check ended (the walkthrough starts) or the run finished with a guide.
  const guideReady = walkStartSeq !== null || f?.outcome === "ready";
  const named = model.provider !== "this app";
  const guideName = named ? `${model.provider} guide` : "new guide";

  // ---- The browser tab's title follows the run, so a viewer in another tab sees where it is. Rewritten every 5 s (the
  // clock needs it, and Next.js may set the page's own title after this runs); not restored on leaving the page.
  // While the walkthrough agent still tries the guide, the tab says so: "ready" only once it has finished (Aryan, 13
  // December 2026). A run that had already ended when the page opened (a guide from the library) leaves the page's own
  // title alone.
  const endedAtLoad = useRef(ended && !replay);
  const walkRunning = walkView?.state === "live";
  const titleState = endedAtLoad.current ? "other" : model.failed && !model.failed.notFound ? "failed" : model.waiting ? "waiting" : walkRunning ? "testing" : guideReady ? "ready" : f ? "other" : model.failed ? "other" : "running";
  const pageTitle = useRef<string | null>(null);
  useEffect(() => {
    if (pageTitle.current === null) pageTitle.current = document.title;
    const set = () => {
      document.title =
        titleState === "running"
          ? `${fmt(currentRunTime())} · ${named ? `Writing the ${guideName}` : "Writing a new guide"}`
          : titleState === "testing"
            ? `${fmt(currentRunTime())} · Our agent is testing the ${guideName}`
          : titleState === "ready"
            ? `✓ ${named ? guideName : "The guide"} is ready`
            : titleState === "failed"
              ? `Stopped · ${guideName}`
              : titleState === "waiting"
                ? `Waiting · ${guideName}`
                : (pageTitle.current ?? document.title);
    };
    set();
    const id = setInterval(set, 5000);
    return () => clearInterval(id);
  }, [titleState, named, guideName]);

  // ---- A browser notification when the guide is ready, only if the viewer asked for one (never asked unprompted).
  // null until known in the browser; "none" where the Notification API does not exist.
  const [notifyPerm, setNotifyPerm] = useState<NotificationPermission | "none" | null>(null);
  useEffect(() => setNotifyPerm(typeof Notification === "undefined" ? "none" : Notification.permission), []);
  const askNotify = () => {
    if (typeof Notification === "undefined") return;
    Notification.requestPermission().then(setNotifyPerm, () => {});
  };
  // Only a moment that happens while the page is open counts, and only the first one: once per run.
  const readyAtLoad = walkStartSeq !== null && !walkStartFresh;
  const readyFresh = !readyAtLoad && (walkStartFresh || toastFor !== null);
  const notified = useRef(false);
  useEffect(() => {
    if (!readyFresh || notified.current) return;
    notified.current = true;
    if (notifyPerm !== "granted" || !document.hidden) return;
    try {
      const n = new Notification(named ? `${model.provider} guide is ready` : "Your guide is ready", { icon: model.logo ? new URL(model.logo.url, window.location.href).href : undefined, tag: `run-${runId}` });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      /* some browsers (Chrome on Android) only show notifications from a service worker */
    }
  }, [readyFresh, notifyPerm, named, model.provider, model.logo, runId]);

  // The collapsed run is a rail fixed to the window's left edge, from the site header's bottom (or the window's top once
  // the header has scrolled away) to the bottom: --rl-rail-top follows the header.
  useEffect(() => {
    const set = () => {
      const h = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
      document.documentElement.style.setProperty("--rl-rail-top", `${Math.max(0, Math.round(h))}px`);
    };
    set();
    window.addEventListener("scroll", set, { passive: true });
    window.addEventListener("resize", set);
    return () => {
      window.removeEventListener("scroll", set);
      window.removeEventListener("resize", set);
    };
  }, []);

  // ---- The two-pane layout (Aryan, 12 December 2026): the run column beside the guide being built.
  const [runOpen, setRunOpen] = useState(startOpen);
  const [runFull, setRunFull] = useState(false);
  // On narrow screens the run column is a drawer at the bottom: 0 peeking, 1 half open, 2 fully open.
  const [drawer, setDrawer] = useState<0 | 1 | 2>(0);
  const runEl = useRef<HTMLElement>(null);
  const sheet = useSheetDrag(runEl, drawer, setDrawer);
  // The walkthrough view: the index of the method it opened on, or null when closed.
  const [walkOpen, setWalkOpen] = useState<number | null>(null);
  // Time and cost of this run: loaded once the run has ended (none for runs saved before usage was recorded).
  const cost = useRunCost(runId, ended);
  const [costOpen, setCostOpen] = useState(false);
  const costBtn = (variant: "head" | "rail" | "body", tabIndex?: number) => (cost ? <CostButton cost={cost} variant={variant} tabIndex={tabIndex} onOpen={() => setCostOpen(true)} /> : null);
  // A provider with no OAuth shows its guide page like any other (Aryan, 13 December 2026); only "no such app" does not.
  const twoPane = !(f && f.outcome === "not_found") && !model.failed?.notFound;
  // The "app" searcher's first answer that there is no OAuth, shown in the run until the guide is ready.
  const verdict = events.find((e) => e.kind === "oauth_verdict");
  const verdictEl = verdict && !f && !model.failed && (
    <p className="rp-verdict" role="status">
      {verdict.message}
    </p>
  );
  const running = !ended && !model.waiting;
  const runTool = walkView?.state === "live" ? "globe" : model.phases.find((p) => p.state === "active")?.id === "search" ? "search" : model.phases.find((p) => p.state === "active")?.id === "check" ? "check" : "pencil";
  const phaseLine = model.failed ? "Research stopped" : f ? "Guide is ready" : model.waiting ? "Waiting for a free slot" : walkView?.state === "live" ? "Walkthrough agent: trying the guide" : (model.agents.find((x) => x.state === "live")?.activity.phrase ?? (model.starting.shown ? model.starting.text : (model.phases.find((p) => p.state === "active")?.name ?? "Working")));

  const notFoundCard = f && f.outcome === "not_found" && (result || resultTried) && (
    <NotFoundCard typed={shownName(input, model.provider)} summary={runSentence(f)} data={result} arrive={fresh(f.seq)} />
  );
  const failedCard = model.failed && <FailedCard f={model.failed} provider={model.provider} input={input} />;
  const toastEl = <ReadyToast shown={!!toast} title={toast?.title ?? ""} note={toast?.note ?? null} agent={toast?.agent ?? null} logo={model.logo?.url ?? null} name={model.provider} onClose={() => setToast(null)} />;
  const phasesEl = !model.failed?.notFound && <Phases phases={phases} fresh={fresh} />;
  const queueEl = model.queueAhead !== null && <QueueChip ahead={model.queueAhead} />;
  const walkLive = walkView && (walkView.players.length > 0 || walkView.state === "live");
  const agentsEl = !model.failed?.notFound && !model.waiting && (
    <div className="rp-agents">
      <div className={`rp-collapse${model.starting.shown ? " open" : ""}`}>
        <div>
          <div className="rp-start-line">
            <Mark state="live" />
            <span>{model.starting.text}</span>
          </div>
        </div>
      </div>
      {model.agents.map((a, i) => (
        <Drawer key={a.id} a={a} index={i} open={!!open[a.id]} onToggle={toggle} fresh={fresh} />
      ))}
      {walkView && (walkView.state !== "wait" || model.agents.length > 0) && (
        <Drawer a={walkView.state === "wait" ? { ...walkView.agent, seq: model.agents[0]?.seq ?? 0 } : walkView.agent} index={model.agents.length} open={!!open.walkthrough} onToggle={toggle} fresh={fresh}>
          {walkLive ? <WalkthroughBody view={walkView} slug={walkSlug} fresh={fresh} onExpand={twoPane ? (i) => setWalkOpen(i) : undefined} /> : undefined}
        </Drawer>
      )}
      {model.notices.length > 0 && (
        <div className="rp-notices">
          {model.notices.map((r) => (
            <RowView key={r.id} r={r} fresh={fresh(r.seq)} />
          ))}
        </div>
      )}
    </div>
  );

  if (!twoPane) {
    return (
      <div className="rp">
        <Header model={model} note={note} original={otherScriptName(input, model.provider)} reconnecting={reconnecting && !ended} fresh={fresh} />
        {notFoundCard}
        {failedCard}
        {toastEl}
        {phasesEl}
        {queueEl}
        <ComposioCard model={model} />
        {agentsEl}
      </div>
    );
  }

  const botState = model.failed ? "wait" : f ? "done" : running ? "live" : "wait";
  const reconnectShown = reconnecting && !ended;
  const reconnectChip = (
    <span className="rp-estimate rp-reconnect rl-reconnect" role="status">
      Reconnecting to the run
    </span>
  );
  // Notifications: offered only where the browser has them and the viewer has not blocked them, until the guide is ready.
  const notifyEl =
    !guideReady && notifyPerm && notifyPerm !== "none" && notifyPerm !== "denied" ? (
      notifyPerm === "granted" ? (
        <span className="rl-notify-on">You&rsquo;ll get a notification</span>
      ) : (
        <button type="button" className="rl-text-btn" onClick={askNotify}>
          Notify me when it&rsquo;s ready
        </button>
      )
    ) : null;
  // While the run goes, the viewer may leave: the run goes on on the server, and this page's link shows it again.
  const awayEl = !ended && (
    <div className="rl-away">
      <p>You can close this tab. The guide keeps being written; open this page again to see it.</p>
      {notifyEl && <div className="rl-away-btns">{notifyEl}</div>}
    </div>
  );
  return (
    <div className={`rl${runOpen ? "" : " rl-closed"}${runOpen && runFull ? " rl-full" : ""} rl-d${drawer}`}>
      {/* One panel fixed to the window's left edge (Aryan, 12 December 2026): open it is the run column, closed it
          narrows to the rail; the width animates and the guide follows. Both parts stay mounted so they can cross-fade.
          The whole rail opens the run; the receipt button on it opens the time and cost instead. */}
      <div className="rl-side">
      <div className="rl-rail" aria-hidden={runOpen}>
        <button type="button" className="rl-rail-hit" onClick={() => setRunOpen(true)} aria-label="Open the run" title="Open the run" tabIndex={runOpen ? -1 : 0} />
        <span className="rl-rail-open" aria-hidden="true">
          <SidebarIcon />
        </span>
        <LiveBot tool={runTool} state={botState} />
        <span className="rl-rail-label" aria-hidden="true">RUN</span>
        {costBtn("rail", runOpen ? -1 : 0)}
      </div>
      <aside className="rl-run" aria-label="The run" aria-hidden={!runOpen} ref={runEl}>
        <div className="rl-run-head">
          {/* On a phone the handle is dragged up or down, and a tap opens the run half way or lowers it one step
              (Aryan, 14 December 2026). The arrow beside it is its own button: up, double up, then down. */}
          <button type="button" className="rl-handle" {...sheet} aria-label={drawer === 0 ? "Open the run" : "Lower the run"}>
            <span className="rl-grip" aria-hidden="true" />
            <span className="rl-handle-row">
              <LiveBot tool={runTool} state={botState} />
              {/* On a phone the chip takes the phase line's place: the row has no room for both. */}
              {reconnectShown ? <span className="rl-phase">{reconnectChip}</span> : <span className="rl-phase">{phaseLine}</span>}
              <RunClock model={model} />
            </span>
          </button>
          <button type="button" className="rl-step" onClick={() => setDrawer((d) => ((d + 1) % 3) as 0 | 1 | 2)} aria-label={drawer === 0 ? "Open the run" : drawer === 1 ? "Open the run fully" : "Hide the run"}>
            <DrawerIcon state={drawer} />
          </button>
          <div className="rl-run-title">
            <LiveBot tool={runTool} state={botState} />
            <span className="rl-run-name">Run</span>
            <RunClock model={model} />
            {!reconnectShown && <TimeLeft phases={phases} />}
            <span className="rl-run-btns">
              {costBtn("head")}
              {runFull ? (
                <button type="button" className="rl-btn" onClick={() => setRunFull(false)} aria-label="Collapse the run" title="Collapse the run">
                  <ShrinkIcon />
                </button>
              ) : (
                <>
                  <button type="button" className="rl-btn" onClick={() => setRunFull(true)} aria-label="Expand the run" title="Expand the run">
                    <ExpandIcon />
                  </button>
                  <button type="button" className="rl-btn" onClick={() => setRunOpen(false)} aria-label="Hide the run" title="Hide the run">
                    <SidebarIcon />
                  </button>
                </>
              )}
            </span>
            {/* Its own line under the title: beside the clock and the buttons it does not fit the column. */}
            {reconnectShown && <span className="rl-title-note">{reconnectChip}</span>}
          </div>
        </div>
        <div className="rp rl-run-body">
          {costBtn("body")}
          {awayEl}
          {failedCard}
          {phasesEl}
          {queueEl}
          {verdictEl}
          {agentsEl}
        </div>
      </aside>
      </div>
      <section className="rl-guide" aria-label="The guide">
        <LiveGuidePane events={events} runId={runId} provider={model.provider} original={otherScriptName(input, model.provider)} logo={model.logo?.url ?? null} slug={walkSlug} composio={<div className="rp rl-composio"><ComposioCard model={model} /></div>} queueAhead={model.queueAhead} savedGuide={savedGuide} />
      </section>
      <div className="rp rl-fixed">{toastEl}</div>
      {walkOpen !== null && walkView && <WalkView view={walkView} slug={walkSlug} fresh={fresh} start={walkOpen} onClose={() => setWalkOpen(null)} />}
      {cost && <CostDialog cost={cost} provider={model.provider || cost.data.provider} logo={model.logo?.url ?? null} open={costOpen} onClose={() => setCostOpen(false)} />}
    </div>
  );
}

/** The run's clock, in the same style as the header's: running time, then "Took 7:01". */
function RunClock({ model }: { model: RunModel }) {
  const clock = useRef<HTMLSpanElement>(null);
  const took = model.finished?.took ?? model.failed?.took ?? null;
  useEffect(() => {
    if (took !== null) return;
    return onTick(({ t }) => setText(clock.current, fmt(t)));
  }, [took]);
  if (!model.headerRight && took === null) return null;
  return (
    <span className="rp-timer rl-timer" title="Time since the run started">
      <ClockIcon />
      {took !== null ? <span key="took">Took {fmt(took)}</span> : <span key="clock" ref={clock}>{fmt(model.lastT)}</span>}
    </span>
  );
}

/** "about 6 min left" until the guide is ready (minutesLeft in model.ts); empty, and so hidden, when there is no estimate. */
function TimeLeft({ phases }: { phases: PhaseView[] }) {
  const el = useRef<HTMLSpanElement>(null);
  const phasesRef = useRef(phases);
  phasesRef.current = phases;
  useEffect(
    () =>
      onTick(({ t }) => {
        const m = minutesLeft(phasesRef.current, t);
        setText(el.current, m === null ? "" : `about ${m} min left`);
      }),
    [],
  );
  return <span ref={el} className="rp-estimate rl-left" title="Until the guide is ready to read, from the usual length of each stage" />;
}

const ExpandIcon = () => (
  <svg className="rl-ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M9.5 2.5h4v4M13.5 2.5l-5 5M6.5 13.5h-4v-4M2.5 13.5l5-5" />
  </svg>
);
const ShrinkIcon = () => (
  <svg className="rl-ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M13.5 2.5l-4 4M9.5 3v3.5H13M2.5 13.5l4-4M6.5 13V9.5H3" />
  </svg>
);
/** The classic sidebar icon (a panel with a divider near its left edge): opens and hides the run column. */
const SidebarIcon = () => (
  <svg className="rl-ic rl-ic-side" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M6 2.5v11" />
  </svg>
);
/** The phone drawer's three heights in pixels, matching live.css: peeking, half open, fully open. */
function sheetHeights(): [number, number, number] {
  const vh = window.innerHeight;
  return [84, vh * 0.52, vh * 0.88];
}

/** Drag for the phone drawer's handle. The finger moves the drawer; on release it settles on the height nearest
 *  where it was heading, and a quick flick always goes at least one step in its direction. A tap without movement
 *  opens a peeking drawer half way and lowers an open one by one step. Returns the handle's event props. */
function useSheetDrag(runEl: RefObject<HTMLElement | null>, drawer: 0 | 1 | 2, setDrawer: (d: 0 | 1 | 2) => void) {
  const drag = useRef<{ id: number; y0: number; h0: number; y: number; t: number; v: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const end = (to: 0 | 1 | 2) => {
    const el = runEl.current;
    el?.classList.remove("rl-dragging");
    // Removing the inline height lets the CSS transition carry the drawer from where the finger left it.
    if (el) el.style.height = "";
    setDrawer(to);
  };
  return {
    onPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const el = runEl.current;
      if (!el || getComputedStyle(el).position !== "fixed") return; // only the phone layout is a drawer
      drag.current = { id: e.pointerId, y0: e.clientY, h0: el.getBoundingClientRect().height, y: e.clientY, t: e.timeStamp, v: 0, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
      const d = drag.current;
      const el = runEl.current;
      if (!d || d.id !== e.pointerId || !el) return;
      if (!d.moved && Math.abs(e.clientY - d.y0) < 6) return;
      if (!d.moved) {
        d.moved = true;
        el.classList.add("rl-dragging");
      }
      const dt = Math.max(1, e.timeStamp - d.t);
      // Speed in pixels per millisecond, upward positive, smoothed over the last few moves.
      d.v = 0.6 * ((d.y - e.clientY) / dt) + 0.4 * d.v;
      d.y = e.clientY;
      d.t = e.timeStamp;
      const [lo, , hi] = sheetHeights();
      el.style.height = `${Math.min(hi, Math.max(lo, d.h0 + (d.y0 - e.clientY)))}px`;
    },
    onPointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
      const d = drag.current;
      const el = runEl.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      if (!d.moved || !el) return; // a tap: the click handler below decides
      skipClick.current = true;
      setTimeout(() => (skipClick.current = false), 0);
      const hs = sheetHeights();
      const h = el.getBoundingClientRect().height;
      // Where the drawer was heading: its height a fifth of a second on at the release speed.
      const aim = h + d.v * 200;
      let to = hs.reduce((best, x, i) => (Math.abs(x - aim) < Math.abs(hs[best] - aim) ? i : best), 0) as 0 | 1 | 2;
      // A flick moves at least one step from where the drag began.
      if (Math.abs(d.v) > 0.3) {
        if (d.v > 0 && to <= drawer) to = Math.min(2, drawer + 1) as 0 | 1 | 2;
        if (d.v < 0 && to >= drawer) to = Math.max(0, drawer - 1) as 0 | 1 | 2;
      }
      end(to);
    },
    onPointerCancel(e: ReactPointerEvent<HTMLButtonElement>) {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      if (d.moved) end(drawer);
    },
    onClick() {
      if (skipClick.current) return;
      setDrawer(drawer === 0 ? 1 : ((drawer - 1) as 0 | 1));
    },
  };
}

/** The drawer handle's icon: up (open half), double up (open fully), down (hide). */
function DrawerIcon({ state }: { state: 0 | 1 | 2 }) {
  return (
    <svg className="rl-ic rl-drawer-ic" viewBox="0 0 16 16" aria-hidden="true">
      {state === 0 && <path d="M3.5 10l4.5-4.5 4.5 4.5" />}
      {state === 1 && <path d="M3.5 8l4.5-4.5 4.5 4.5M3.5 12.5l4.5-4.5 4.5 4.5" />}
      {state === 2 && <path d="M3.5 6l4.5 4.5 4.5-4.5" />}
    </svg>
  );
}

/** The walkthrough view: the methods on the left, the chosen method's browser, screenshots or answer on the right. */
function WalkView({ view, slug, fresh, start, onClose }: { view: WalkViewModel; slug: string | null; fresh: (seq: number) => boolean; start: number; onClose: () => void }) {
  const [pick, setPick] = useState<number>(start);
  // Opened on the method the agent is working on, the view follows the agent to its next method, until the viewer
  // picks a method themselves (Aryan, 13 December 2026: the view stayed on a finished method).
  const workingAt = view.players.findIndex((p) => p.phase === "working");
  const [follow, setFollow] = useState(view.state === "live" && start === workingAt);
  const at = Math.min(follow && workingAt >= 0 ? workingAt : pick, Math.max(0, view.players.length - 1));
  const m = view.players[at];
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    // A card over the page: the guide stays visible behind it. A click outside the card closes it.
    <div className="rl-walk" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="rl-walk-card" role="dialog" aria-modal="true" aria-label="Walkthrough agent">
      <div className="rl-walk-head">
        <LiveBot tool="globe" state={view.state === "live" ? "live" : view.state === "done" ? "done" : "wait"} />
        <span className="rl-walk-title">Walkthrough agent: trying every method</span>
        <button type="button" className="rl-btn rl-close" onClick={onClose} aria-label="Close" title="Close">
          <svg className="rl-ic" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div className="rl-walk-body">
        <div className="rl-walk-side">
          <nav className="rl-walk-list" aria-label="Methods">
            {view.players.map((p, i) => {
              // The square's colour is always said in words next to it (Aryan, 13 December 2026: squares alone meant nothing).
              const word = p.status ? p.status.label : p.stopped ? "Stopped" : p.phase === "working" && view.state === "live" ? "Working on it now" : p.phase === "waiting" ? "Not started yet" : view.state === "live" ? "Finished, result at the end" : "Finished";
              const tone = p.status ? p.status.status : p.stopped ? "failed" : p.phase;
              return (
                <button type="button" key={p.id} className={`rl-walk-m${i === at ? " on" : ""}`} onClick={() => {
                    setPick(i);
                    setFollow(false);
                  }}
                  aria-pressed={i === at}
                >
                  <span className="rl-walk-mh">
                    <i className={`rl-sq is-${tone}`} aria-hidden="true" />
                    <span>
                      Method {i + 1} · {p.title}
                    </span>
                  </span>
                  {p.phase === "waiting" && view.state === "live" ? (
                    <span className="rl-walk-skel" aria-label="Not started yet" />
                  ) : (
                    <span className={`rl-walk-st is-${tone}`}>{word}</span>
                  )}
                </button>
              );
            })}
          </nav>
          {/* Under the list, once the walkthrough is done: the agent's own summary, shown as a message from the agent. */}
          {view.summary && (
            <div className="rl-walk-msg" aria-label="What our agent found">
              <div className="rl-walk-msg-who">
                <span className="rl-walk-msg-avatar">
                  <LiveBot tool="check" state="done" small />
                </span>
                <span className="rl-walk-msg-name">Walkthrough agent</span>
                <span className="rl-walk-msg-tag">What I found</span>
              </div>
              <p className="rl-walk-msg-text">{view.summary}</p>
            </div>
          )}
        </div>
        <div className="rl-walk-main rp">{m && <WalkthroughBody view={{ ...view, players: [m] }} slug={slug} fresh={fresh} first={at + 1} fixed />}</div>
      </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header

function Header({ model, note, original, reconnecting, fresh }: { model: RunModel; note: string | null; original: string | null; reconnecting: boolean; fresh: (seq: number) => boolean }) {
  const clock = useRef<HTMLSpanElement>(null);
  const took = model.finished?.took ?? model.failed?.took ?? null;
  useEffect(() => {
    if (took !== null) return;
    return onTick(({ t }) => setText(clock.current, fmt(t)));
  }, [took]);
  const out = model.finished?.outcome;
  const sub =
    out === "not_found"
      ? "No app found"
      : out === "no_oauth"
        ? "No OAuth app to register"
        : model.finished
          ? "Setup guide written"
          : model.failed
            ? model.failed.notFound
              ? "Run not found"
              : "Research stopped"
            : model.waiting
              ? "Setup guide not started yet"
              : "Writing a setup guide";
  return (
    <header className="rp-head">
      <LogoTile url={model.logo?.url ?? null} name={model.provider} animate={!!model.logo && fresh(model.logo.seq)} ended={took !== null} />
      <div className="rp-who">
        <h1>
          {model.provider}
          {original && <span className="rp-original"> {original}</span>}
        </h1>
        <div className="rp-sub">{sub}</div>
        {note && <div className="rp-note">{note}</div>}
      </div>
      {/* The estimate sits left of the timer, so the timer box always ends on the column edge. While the run waits, the row
          stays in the layout but is hidden, so nothing moves when the run starts. A run that never started has no row. */}
      {(model.headerRight || model.waiting) && (
        <div className={`rp-right${model.headerRight ? "" : " off"}`}>
          {reconnecting ? (
            <span className="rp-estimate rp-reconnect" role="status">
              Reconnecting to the run
            </span>
          ) : took === null ? (
            <span className="rp-estimate">Usually 10 to 12 min</span>
          ) : null}
          <span className="rp-timer" title="Time since the run started">
            <ClockIcon />
            {/* Two different elements: the running clock is written by the shared tick, the final time only by React. */}
            {took !== null ? <span key="took">Took {fmt(took)}</span> : <span key="clock" ref={clock}>{fmt(model.lastT)}</span>}
          </span>
        </div>
      )}
    </header>
  );
}

/**
 * A shimmering skeleton until the logo has loaded, then the logo crossfades and scales in. A run that ended with no
 * logo, or a logo that failed to load, shows a still outlined tile instead of a skeleton that never stops.
 */
function LogoTile({ url, name, animate, small, ended }: { url: string | null; name: string; animate: boolean; small?: boolean; ended?: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    setFailed(false);
    const el = img.current;
    // The image may have loaded, or failed, before the page became interactive.
    if (el && el.complete && el.src) {
      if (el.naturalWidth > 0) setLoaded(true);
      else setFailed(true);
    }
  }, [url]);
  const has = !!url && loaded && !failed;
  return (
    <div className={`rp-logo${has ? " has" : ""}${animate ? "" : " still"}${small ? " small" : ""}${(ended && !url) || failed ? " none" : ""}`}>
      <span className="ph" />
      <span className="lg">
        {url && !failed && (
          // eslint-disable-next-line @next/next/no-img-element
          <img ref={img} src={url} alt={`${name} logo`} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
        )}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phase strip: segment widths follow the usual length of each phase.

function Phases({ phases, fresh: _fresh }: { phases: PhaseView[]; fresh: (seq: number) => boolean }) {
  const fills = useRef<(HTMLElement | null)[]>([]);
  const phasesRef = useRef(phases);
  phasesRef.current = phases;
  const seenDone = useRef<Set<string> | null>(null);
  const [flash, setFlash] = useState<Record<string, number>>({});
  // A phase that finishes while the page is open flashes once; phases done at load do not.
  useEffect(() => {
    const done = new Set(phases.filter((p) => p.state === "done").map((p) => p.id));
    if (seenDone.current) {
      const now = [...done].filter((id) => !seenDone.current!.has(id));
      if (now.length) setFlash((f) => ({ ...f, ...Object.fromEntries(now.map((id) => [id, Date.now()])) }));
    }
    seenDone.current = done;
  }, [phases]);
  useEffect(
    () =>
      onTick(({ t }) => {
        phasesRef.current.forEach((p, i) => {
          const el = fills.current[i];
          if (!el) return;
          const w = p.state === "done" || p.state === "notfound" ? "100%" : p.state === "active" && p.start !== null ? `${Math.min(94, Math.max(0, ((t - p.start) / p.typical) * 94)).toFixed(2)}%` : p.state === "failed" && p.start !== null ? el.style.width || "8%" : "0%";
          if (el.style.width !== w) el.style.width = w;
        });
      }),
    [],
  );
  const cols = phases.map((p) => (p.typical < 20 ? "minmax(104px, 20fr)" : `minmax(104px, ${p.typical}fr)`)).join(" ");
  return (
    <ol className="rp-phases" style={{ gridTemplateColumns: cols }} aria-label="Progress by phase">
      {phases.map((p, i) => (
        <li key={p.id} className={`rp-ph ${p.state}${flash[p.id] ? " flash" : ""}`} onAnimationEnd={() => setFlash((f) => ({ ...f, [p.id]: 0 }))}>
          <div className="bar">
            <b ref={(el) => void (fills.current[i] = el)} />
          </div>
          <div className="nm">{p.name}</div>
          <div className="st">{p.state === "done" && p.id !== "ready" && p.end !== null ? fmt(p.end) : ""}</div>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Composio card: skeleton and answer share one grid cell, so the height never jumps.

function ComposioCard({ model }: { model: RunModel }) {
  const c = model.composio;
  if (c.state === "none") return null;
  const answered = c.state === "answered";
  return (
    <section className={`rp-cz${answered ? " answered" : ""}`} aria-label="Composio">
      <div className="rp-cz-tile">
        <ComposioMark />
      </div>
      <div>
        <div className="rp-cz-label">Composio</div>
        <div className="rp-cz-stack">
          <div className="rp-cz-skel" aria-hidden={answered}>
            <div className="rp-sk h" />
            <div className="rp-sk" style={{ width: "94%" }} />
            <div className="rp-sk" style={{ width: "71%" }} />
            <div className="rp-cz-wait">
              <Mark state="live" />
              Checking whether Composio already has a {model.provider} app
            </div>
          </div>
          <div className="rp-cz-ans" aria-live="polite">
            {answered && (
              <>
                <h2>{c.heading}</h2>
                <p>{c.body}</p>
                {c.links.length > 0 && (
                  <div className="links">
                    {c.links.map((l) => (
                      <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                        {l.label}
                      </a>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// One drawer per agent.

const OFFSETS = [0, 4, 7, 2, 5, 8, 3];
const PHRASE_DWELL = 1400;

/** `children`: a body in place of the list of rows (the walkthrough agent's players). */
const Drawer = memo(function Drawer({ a, index, open, onToggle, fresh, children }: { a: AgentView; index: number; open: boolean; onToggle: (id: string) => void; fresh: (seq: number) => boolean; children?: ReactNode }) {
  const svgHost = useRef<HTMLSpanElement>(null);
  const lead = useRef<HTMLSpanElement>(null);
  const tails = useRef<(HTMLSpanElement | null)[]>([]);
  const tm = useRef<HTMLSpanElement>(null);
  const ctl = useRef<{ bot: BotState | null; want: Activity; shown: string | null; shownAt: number; layer: number; state: AgentView["state"]; start: number | null; end: number | null }>({
    bot: null,
    want: a.activity,
    shown: null,
    shownAt: 0,
    layer: 0,
    state: a.state,
    start: a.start,
    end: a.end,
  });
  const [appearing] = useState(() => fresh(a.seq));

  const showPhrase = (act: Activity) => {
    const c = ctl.current;
    const cur = c.shown ?? "";
    const text = act.phrase;
    c.shown = text;
    c.shownAt = performance.now();
    if (c.bot) c.bot.toolWant = botTool(act.tool);
    // Only the changed end crossfades: "Reading a.com" to "Reading b.com" keeps "Reading ".
    const cw = cur.split(" ");
    const nw = text.split(" ");
    let k = 0;
    while (k < cw.length - 1 && k < nw.length - 1 && cw[k] === nw[k]) k++;
    const leadText = k ? `${nw.slice(0, k).join(" ")} ` : "";
    const on = tails.current[c.layer];
    const off = tails.current[1 - c.layer];
    if (!on || !off) return;
    setText(lead.current, leadText);
    on.textContent = cur.slice(leadText.length);
    off.textContent = text.slice(leadText.length);
    on.classList.remove("on");
    off.classList.add("on");
    c.layer = 1 - c.layer;
  };

  // Bind the robot once, and run this drawer's part of the shared clock.
  useEffect(() => {
    const svg = svgHost.current?.querySelector("svg");
    const c = ctl.current;
    if (svg) c.bot = bindBot(svg as SVGSVGElement, OFFSETS[index % OFFSETS.length]);
    if (c.bot) {
      c.bot.live = c.state === "live";
      if (appearing) c.bot.request = DROP;
    }
    showPhrase(c.want);
    const mountedAt = performance.now();
    return onTick(({ t, frame, now }) => {
      if (c.bot) botFrame(c.bot, frame, reducedMotion());
      if (c.want.phrase !== c.shown && (now - c.shownAt >= PHRASE_DWELL || c.state !== "live" || now - mountedAt < 500)) showPhrase(c.want);
      else if (c.bot && c.shown === c.want.phrase) c.bot.toolWant = botTool(c.want.tool);
      setText(tm.current, c.state === "live" && c.start !== null ? fmt(t - c.start) : (c.state === "done" || c.state === "failed") && c.start !== null && c.end !== null ? fmt(c.end - c.start) : "");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Model changes: new wanted phrase, state, and one-off hops for what just happened.
  const prevLiveRows = useRef<Set<string>>(new Set(a.rows.filter((r) => r.live).map((r) => r.id)));
  useLayoutEffect(() => {
    const c = ctl.current;
    const was = c.state;
    c.want = a.activity;
    c.state = a.state;
    c.start = a.start;
    c.end = a.end;
    if (c.bot) {
      c.bot.live = a.state === "live";
      if (was === "live" && a.state === "done") c.bot.request = DOUBLE;
      else {
        const liveNow = new Set(a.rows.filter((r) => r.live).map((r) => r.id));
        const finished = [...prevLiveRows.current].some((id) => !liveNow.has(id) && a.rows.some((r) => r.id === id));
        if (finished && a.state === "live") c.bot.request = c.bot.request ?? BIG;
        prevLiveRows.current = liveNow;
      }
      if (a.state !== "live") c.bot.toolWant = a.state === "done" ? "none" : c.bot.toolWant;
    }
  }, [a]);

  const disabled = a.state === "wait" || (!children && a.rows.length === 0);
  const isOpen = open && !disabled;
  const style = appearing ? ({ animationDelay: `${index * 60}ms` } as CSSProperties) : undefined;
  return (
    <section className={`rp-drawer is-${a.state}${appearing ? " appear" : ""}`} style={style}>
      <button type="button" className="rp-dh" aria-expanded={isOpen} aria-controls={`rp-db-${a.id}`} disabled={disabled} onClick={() => onToggle(a.id)}>
        <span className="rp-tag" title={a.role ? `${a.role}: ${a.name}` : a.name}>
          <span className="rp-tag-bot" ref={svgHost}>
            <Robot />
          </span>
          <span className="nm">
            {a.role && <span className="role">{a.role}</span>}
            <span className={`who${a.short ? " has-short" : ""}`}>{a.name}</span>
            {a.short && <span className="who-short">{a.short}</span>}
          </span>
        </span>
        <span className="rp-phr">
          <span className="lead" ref={lead} />
          <span className="tails">
            <span className="on" ref={(el) => void (tails.current[0] = el)} />
            <span ref={(el) => void (tails.current[1] = el)} />
          </span>
        </span>
        <span className={`rp-cnt${a.state === "live" && a.counts ? "" : " off"}`}>{a.counts}</span>
        <span className="rp-tm" ref={tm} />
        <Chevron />
      </button>
      <div className={`rp-collapse${isOpen ? " open" : ""}`} id={`rp-db-${a.id}`}>
        <div>
          {children ?? <RowList rows={a.rows} live={a.state === "live"} fresh={fresh} />}
        </div>
      </div>
    </section>
  );
});

/** One flat list in time order. Keeps the newest row in view while the agent works, unless the user scrolled up. */
function RowList({ rows, live, fresh }: { rows: Row[]; live: boolean; fresh: (seq: number) => boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const count = useRef(rows.length);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (rows.length !== count.current && live && nearBottom.current) el.scrollTop = el.scrollHeight;
    count.current = rows.length;
  }, [rows.length, live]);
  useLayoutEffect(() => {
    // Open on the newest rows.
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  return (
    <div
      className="rp-rows"
      ref={list}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 12;
      }}
    >
      {rows.map((r) => (
        <RowView key={r.id} r={r} fresh={fresh(r.seq)} />
      ))}
    </div>
  );
}

const RowView = memo(
  function RowView({ r, fresh }: { r: Row; fresh: boolean }) {
    const [enter] = useState(fresh);
    const known = useRef(r.titles?.length ?? 0);
    const titles = r.titles;
    useEffect(() => {
      known.current = titles?.length ?? 0;
    });
    const tone = r.kind === "warn" || r.icon === "warn" ? " warn" : "";
    return (
      <div className={`rp-row${r.live ? " is-live" : " is-done"}${r.superseded ? " superseded" : ""}${tone}${r.kind === "check" ? " wide" : ""}${enter ? " enter" : ""}`}>
        <RowIcon name={r.icon} />
        <span className="verb">{r.live ? liveVerb(r) : r.verb}</span>
        <span className="rc" title={r.titles ? r.titles.join(", ") : r.content}>
          {titles
            ? titles.map((t, i) => (
                <span key={i} className={i >= known.current ? "add" : undefined}>
                  {(i ? ", " : "") + t}
                </span>
              ))
            : r.segments
              ? r.segments.map((s, i) => (
                  <span key={i} className={s.tone ? `t-${s.tone}` : undefined}>
                    {s.text}
                  </span>
                ))
              : r.content}
        </span>
      </div>
    );
  },
  (p, n) => p.fresh === n.fresh && p.r.superseded === n.r.superseded && p.r.live === n.r.live && p.r.verb === n.r.verb && p.r.content === n.r.content && p.r.segments === n.r.segments && (p.r.titles?.length ?? 0) === (n.r.titles?.length ?? 0),
);

function liveVerb(r: Row): string {
  if (r.kind === "search") return r.verb.replace(/^Searched/, "Searching");
  if (r.kind === "read") return r.verb.replace(/^Read again/, "Reading again").replace(/^Read /, "Reading ");
  if (r.kind === "endpoint") return "Checking endpoint";
  return r.verb;
}

// ---------------------------------------------------------------------------
// Finished and failed cards

function FinishedCard({ f, provider, logo, fresh }: { f: FinishedView; provider: string; logo: string | null; fresh: boolean }) {
  const [arrive] = useState(fresh);
  // Not found and no OAuth have their own cards (NoResultCard.tsx).
  const heading = f.outcome === "incomplete" ? `Your ${provider} guide was saved, but it is incomplete` : `Your ${provider} guide is ready`;
  const took = f.outcome === "incomplete" ? `${f.message.replace(/^Guide saved, but incomplete:\s*/, "")}` : `Researched, written and checked in ${fmt(f.took)}.`;
  const stats: { label: string; n: number; of?: number; fine?: string }[] = [
    { label: "Web searches", n: f.searches },
    { label: "Pages read", n: f.pages },
  ];
  if (f.quotes) stats.push({ label: "Quotes found on their pages", n: f.quotes.found, of: f.quotes.total });
  if (f.checked) {
    const c = f.checked;
    stats.push({ label: "Claims checked by a second model", n: c.supported + c.partly + c.not, fine: `${c.supported} supported, ${c.partly} partly, ${c.not} not. ${c.repaired} repaired.` });
  }
  return (
    <section className={`rp-ready${f.outcome === "incomplete" ? " muted" : ""}${arrive ? " arrive count" : ""}`} aria-live="polite">
      <div className="top">
        <LogoTile url={logo} name={provider} animate={false} small ended />
        <div>
          <h2>{heading}</h2>
          <div className="took">{took}</div>
        </div>
      </div>
      <dl className="rp-stats" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
        {stats.map((s) => (
          <div key={s.label}>
            <dt>{s.label}</dt>
            <dd aria-label={s.of !== undefined ? `${s.n} of ${s.of}` : String(s.n)}>
              <span className="n" style={{ "--to": s.n } as CSSProperties} aria-hidden="true" />
              {s.of !== undefined && <span aria-hidden="true"> of {s.of}</span>}
            </dd>
            {s.fine && <span className="fine">{s.fine}</span>}
          </div>
        ))}
      </dl>
      {f.slug && (
        <BurstLink className="rp-open" href={`/guides/${f.slug}`}>
          Open the guide
        </BurstLink>
      )}
    </section>
  );
}

/**
 * The note at the top right: the company logo, a tick and its title, and, while the walkthrough agent works, the agent
 * with one line. Only the X is a button. Its status line is always in the page (empty until the note shows), so screen
 * readers hear the title and not the buttons around it.
 */
function ReadyToast({ shown, title, note, agent, logo, name, onClose }: { shown: boolean; title: string; note: string | null; agent: "live" | "done" | null; logo: string | null; name: string; onClose: () => void }) {
  const [logoOk, setLogoOk] = useState(true);
  return (
    <div className="rp-toast-host">
      <span className="sr-only" role="status">
        {shown ? title : ""}
      </span>
      {shown && (
        <div className="rp-toast">
          <div className={`rp-toast-main${note ? " has-note" : ""}`}>
            <span className="rp-toast-mark">
              {logo && logoOk ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="rp-toast-logo" src={logo} alt="" onError={() => setLogoOk(false)} />
              ) : (
                <span className="rp-toast-logo rp-toast-initial" aria-hidden="true">
                  {name.trim().charAt(0).toUpperCase()}
                </span>
              )}
              <svg className="rp-toast-tick" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 8.5l2.5 2.5 5.5-6" pathLength={1} />
              </svg>
            </span>
            <span className="rp-toast-words">
              <span className="rp-toast-text">{title}</span>
              {note && (
                <span className="rp-toast-agent">
                  {agent && <LiveBot tool="globe" state={agent} small />}
                  <span className="rp-toast-note">{note}</span>
                </span>
              )}
            </span>
          </div>
          <button type="button" className="rp-toast-x" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

function FailedCard({ f, provider, input }: { f: FailedView; provider: string; input: string | null }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  async function retry() {
    if (!input) return;
    setRetrying(true);
    setRetryError(null);
    const r = await requestRun(input, { refresh: true });
    if (r.ok) {
      router.push(r.href);
      return;
    }
    setRetryError(r.error);
    setRetrying(false);
  }
  const heading = f.notFound ? "There is no run with this address" : f.interrupted ? `The research for ${provider} was interrupted` : `The research for ${provider} stopped with an error`;
  const text = f.notFound ? "The link may be mistyped, or the run was removed." : f.neverStarted ? f.message : f.interrupted ? "The server stopped before the run finished. Nothing was saved from it." : f.message;
  return (
    <section className="rp-failed" role="alert">
      <h2>{heading}</h2>
      <p>{text}</p>
      <div className="rp-actions">
        {input && !f.notFound && (
          <button type="button" className="rp-open" onClick={retry} disabled={retrying}>
            {retrying ? "Starting again" : "Try again"}
          </button>
        )}
        <Link className="rp-back" href="/">
          Search again
        </Link>
      </div>
      {retryError && <p className="rp-retry-error">{retryError}</p>}
    </section>
  );
}
