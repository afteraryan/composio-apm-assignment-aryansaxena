/**
 * What the run view needs for one run, read on the server: its events, the near matches of a run that found no such
 * app, and the walkthrough. Read by the guide page (/guides/<slug>), the one page of a guide with its run in a sidebar
 * (Aryan, 12 December 2026), and by the development replay at /runs/<runId>?replay=1.
 */
import type { WalkInput } from "@/components/run/RunView";
import { loadRun } from "@/lib/agent/run";
import { walkthroughOn } from "@/lib/agent/walkthrough-stage";
import type { DoneData, Guide, RunEvent } from "@/lib/guide/schema";
import { readGuide } from "@/lib/guide/store";
import { noResultOf, type NoResultData } from "@/lib/guide/no-result";
import { agentVerifiedSteps, methodStatuses } from "@/lib/guide/walkthrough";

export type RunProps = { run: Awaited<ReturnType<typeof loadRun>>; events: RunEvent[]; result: NoResultData | null; walk: WalkInput | null; hasWalkEvents: boolean };

/** The run view's inputs for a run. `replaying`: a development replay of a saved run. */
export async function runProps(runId: string, replaying = false): Promise<RunProps> {
  const run = await loadRun(runId).catch(() => null);
  // Copy the events: a live run's list keeps growing while this page renders.
  const events: RunEvent[] = run ? [...run.events] : [];
  if (!run) events.push({ seq: 1, at: new Date().toISOString(), elapsedMs: 0, kind: "error", message: "No run with this id." });
  else if (run.status !== "running" && !events.some((e) => e.kind === "done" || e.kind === "error")) {
    // A saved log without a final event: the server stopped during the run (the event stream says the same).
    events.push({ seq: events.length + 1, at: new Date().toISOString(), elapsedMs: events.at(-1)?.elapsedMs ?? 0, kind: "error", message: "This run was interrupted before it finished." });
  }

  // A run that found no such app: its saved record adds the near matches and what to check to the card.
  const done = events.find((e) => e.kind === "done")?.data as DoneData | undefined;
  let result: NoResultData | null = null;
  // The guide is read once the run has finished: a running run's guide on disk may be an older one.
  const guideSlug = done?.slug ?? (run && run.status !== "running" ? run.slug : null);
  const g: Guide | null = guideSlug ? await readGuide(guideSlug).catch(() => null) : null;
  if (done?.outcome === "provider_not_found" && g) result = noResultOf(g);

  // The walkthrough agent: this run's own walkthrough events, else the walkthrough saved on the finished guide.
  const hasWalkEvents = events.some((e) => e.kind === "walkthrough");
  const saved = done && done.outcome !== "provider_not_found" && !hasWalkEvents ? (g?.walkthrough ?? null) : null;
  // A live run will have a walkthrough when this server runs it (on unless GUIDE_WALKTHROUGH=off): its row waits from the start.
  // A replay of a saved run that had a walkthrough shows the row waiting from the start too, as the live run did.
  const expected = (!!run && run.status === "running" && walkthroughOn()) || (replaying && hasWalkEvents);
  const walk: WalkInput | null =
    run && (hasWalkEvents || saved || expected)
      ? { slug: run.slug, steps: g?.steps ? g.steps.map(({ title, url, stage, sessionCode }) => ({ title, url, stage, sessionCode })) : null, verifiedCount: g ? agentVerifiedSteps(g).length : null, statuses: g ? methodStatuses(g) : null, saved, expected, videos: (g?.walkthrough as { videos?: unknown } | undefined)?.videos ?? null, codeMethod: g ? (g.registration?.method ?? null) : undefined }
      : null;
  return { run, events, result, walk, hasWalkEvents };
}
