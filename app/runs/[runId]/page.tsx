import RunView, { type ReplayOptions } from "@/components/run/RunView";
import type { DraftEventData, Guide, RunEvent } from "@/lib/guide/schema";
import { TEXT_KEYS } from "@/lib/agent/draft-stream";
import { readGuide } from "@/lib/guide/store";
import { runProps } from "@/lib/run-view/run-props";
import { loadRun } from "@/lib/agent/run";
import { notFound, redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Replay of a run - OAuth setup guides" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function RunPage({ params, searchParams }: { params: Promise<{ runId: string }>; searchParams: Promise<Search> }) {
  const { runId } = await params;
  const q = await searchParams;
  const replaying = process.env.NODE_ENV === "development" && one(q.replay) === "1";
  // One page per guide (Aryan, 12 December 2026): a run's address forwards to its guide's page, with the run sidebar
  // open. Only the development replay (?replay=1) still plays here.
  if (!replaying) {
    const r = await loadRun(runId).catch(() => null);
    if (!r?.slug) notFound();
    redirect(`/guides/${encodeURIComponent(r.slug)}?run=${encodeURIComponent(runId)}`);
  }
  const { run, events, result, walk } = await runProps(runId, replaying);

  // Development only: ?replay=1 plays this saved run on its recorded timing (from=seconds, speed=times, pause=1).
  let replay: ReplayOptions | null = null;
  if (process.env.NODE_ENV === "development" && one(q.replay) === "1" && run) {
    const num = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
    // Older run logs do not carry the writer's text on their draft events: it is added from the saved guide.
    const saved = await readGuide(run.slug).catch(() => null);
    replay = { events: saved ? withDraftValues(events, saved) : events, from: num(one(q.from), 0), speed: num(one(q.speed), 1), pause: one(q.pause) === "1" };
  }
  return (
    <>
      {replay && <ReplayBar runId={runId} events={events} from={replay.from} speed={replay.speed} pause={replay.pause} />}
      <RunView key={replay ? `${runId}-replay-${replay.from}` : runId} runId={runId} input={run?.input ?? null} initialEvents={events} result={result} replay={replay} walk={walk} />
    </>
  );
}

/**
 * Development replay only: a copy of the events where each draft "done" event of a field the run page shows early, and
 * of each step, carries its value from the saved guide (steps matched by title), as a live run's events do now.
 */
function withDraftValues(events: RunEvent[], g: Guide): RunEvent[] {
  // otherWays: older run logs; alternateMethods: runs from 12 December 2026 on.
  const fields: Record<string, unknown> = { overview: g.overview, beforeYouStart: g.beforeYouStart, otherWays: g.otherWays, alternateMethods: g.alternateMethods, blockers: g.blockers, couldNotVerify: g.couldNotVerify };
  return events.map((e) => {
    const d = e.data as DraftEventData | undefined;
    if (e.kind !== "draft" || !d || d.phase !== "done" || d.value !== undefined || !d.key) return e;
    let value: unknown;
    if (d.key === "steps" && d.step !== undefined) value = d.title ? g.steps.find((s) => s.title === d.title) : undefined;
    else if (d.key in fields && (TEXT_KEYS.has(d.key) || d.key === "otherWays")) value = fields[d.key];
    return value === undefined || value === null ? e : { ...e, data: { ...d, value } };
  });
}

/**
 * Development only: jump to the moments of a replayed run that the run page shows differently, and set its speed.
 * Each moment is found in the run's own events, so it works for any saved run.
 */
function ReplayBar({ runId, events, from, speed, pause }: { runId: string; events: RunEvent[]; from: number; speed: number; pause: boolean }) {
  const t = (e: RunEvent | undefined, add = 0) => (e ? Math.max(0, Math.round(e.elapsedMs / 1000 + add)) : null);
  const ev = events.filter((e) => e.data?.queued !== true);
  const draftOf = (pred: (d: { phase?: string; key?: string; step?: number }) => boolean, nth = 0) => ev.filter((e) => e.kind === "draft" && pred((e.data ?? {}) as { phase?: string; key?: string; step?: number }))[nth];
  const sentBack = ev.find((e) => e.kind === "status" && /sent back/i.test(e.message));
  const walk = ev.find((e) => e.agent === "walkthrough" || e.kind === "walkthrough");
  const end = ev.find((e) => e.kind === "done" || e.kind === "error");
  const moments: [string, number | null][] = [
    ["Start", 0],
    ["Researching", 20],
    ["Writer starts", t(ev.find((e) => e.agent === "writer"), 2)],
    ["Overview written", t(draftOf((d) => d.phase === "done" && d.key === "overview"), 1)],
    ["Writing step 3", t(draftOf((d) => d.phase === "start" && d.step === 3), 1)],
    ["Writer sent back", t(sentBack, 2)],
    ["Rewriting the steps", t(draftOf((d) => d.phase === "start" && d.step === 4, 1), 0)],
    ["Checking", t(ev.find((e) => e.kind === "verify"), 2)],
    ["Checked, walkthrough", t(walk, 2)],
    ["Walkthrough, later", t(walk, 75)],
    ["Done", t(end, -2)],
  ];
  const href = (f: number, sp = speed, p = false) => `/runs/${encodeURIComponent(runId)}?replay=1&from=${f}&speed=${sp}${p ? "&pause=1" : ""}`;
  return (
    <nav className="dev-replay" aria-label="Replay controls (development only)">
      <span className="dev-replay-t">Replay {Math.floor(from / 60)}:{String(Math.round(from % 60)).padStart(2, "0")}{pause ? " (paused)" : ` at ${speed}x`}</span>
      {moments.filter(([, s]) => s !== null).map(([label, s]) => (
        <a key={label} href={href(s!)} className={s === from ? "on" : ""}>
          {label}
        </a>
      ))}
      <span className="dev-replay-sp">
        {[1, 5, 20].map((sp) => (
          <a key={sp} href={href(from, sp)} className={!pause && sp === speed ? "on" : ""}>
            {sp}x
          </a>
        ))}
        <a href={href(from, speed, true)} className={pause ? "on" : ""}>
          Pause
        </a>
      </span>
    </nav>
  );
}
