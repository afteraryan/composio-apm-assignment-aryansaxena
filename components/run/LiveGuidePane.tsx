"use client";
/**
 * The guide pane of the run page: the guide as on the guide page, built up while the run goes. Each section shows the
 * agent working on it until its text arrives (lib/run-view/live-guide.ts decides what each section shows).
 *
 * Where the text comes from: until the check ends, from the writer's draft events (each finished section and step
 * carries its value). Once the check ends, this run's checked guide is read from the server (it is saved before the
 * walkthrough starts), and read again when the run is done, with the walkthrough's results.
 */
import { useEffect, useMemo, useState } from "react";
import GuideBody from "@/components/guide/GuideBody";
import { LiveSection } from "@/components/guide/LiveSection";
import AgentMenu from "@/components/AgentMenu";
import type { Guide, RunEvent } from "@/lib/guide/schema";
import { deriveLiveGuide, type LiveGuide, type SectionId } from "@/lib/run-view/live-guide";
import { draftContent } from "./DraftSections";

/** composio: the run's Composio card, shown until the checked guide is read. queueAhead: guides ahead while the run waits (model.queueAhead). */
/** savedGuide: the finished guide, when the server already has it for this run, so it shows from the first frame instead of the draft. */
/** original: the name as typed in another alphabet, shown next to the provider's name in the title. */
type Props = { events: RunEvent[]; runId: string; provider: string; original?: string | null; logo: string | null; slug: string | null; composio?: React.ReactNode; queueAhead?: number | null; savedGuide?: Guide | null };

/** How often, and how many more times, the checked guide is read again while the server still has an older one. */
const RETRY_MS = 3000;
const RETRIES = 10;

const readGuide = (slug: string): Promise<Guide | null> =>
  fetch(`/api/guides/${encodeURIComponent(slug)}`)
    .then((r) => (r.ok ? (r.json() as Promise<Guide>) : null))
    .catch(() => null);

export default function LiveGuidePane({ events, runId, provider, original = null, logo, slug, composio, queueAhead = null, savedGuide = null }: Props) {
  const live = useMemo(() => deriveLiveGuide(events), [events]);

  // Once the check ends: this run's checked guide. The guide on the server may still be an older run's for a moment.
  const [checkedGuide, setCheckedGuide] = useState<Guide | null>(null);
  useEffect(() => {
    if (!live.checked || live.done || !slug || checkedGuide) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const read = () =>
      readGuide(slug).then((g) => {
        if (stop) return;
        if (g && g.runId === runId) setCheckedGuide(g);
        else if (tries++ < RETRIES) timer = setTimeout(read, RETRY_MS);
      });
    read();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [live.checked, live.done, slug, runId, checkedGuide]);

  // When the run is done: the guide again, read once, now with the walkthrough's results.
  const [doneGuide, setDoneGuide] = useState<Guide | null>(savedGuide && savedGuide.runId === runId ? savedGuide : null);
  useEffect(() => {
    if (!live.done || !slug || doneGuide) return;
    let stop = false;
    readGuide(slug).then((g) => !stop && g && setDoneGuide(g));
    return () => {
      stop = true;
    };
  }, [live.done, slug, doneGuide]);

  const head = (
    <div className="guide-head lv-head">
      <span className={`lv-logo${logo ? " has" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logo && <img src={logo} alt={`${provider} logo`} />}
      </span>
      <h1>
        {provider}
        {original && <span className="rp-original"> {original}</span>}: OAuth app setup guide
      </h1>
      <div className="lv-head-actions">
        {live.done && slug && <AgentMenu slug={slug} />}
      </div>
    </div>
  );

  if (live.done && doneGuide) return <GuideBody raw={doneGuide} live={null} head={head} />;
  // Until the walkthrough is over, its results are not in the guide.
  const checked = live.checked ? checkedGuide : null;
  if (checked) return <GuideBody raw={{ ...checked, walkthrough: undefined } as Guide} live={live.done ? null : live} head={head} />;
  const notice = live.queued ? <QueueNotice ahead={queueAhead ?? 0} /> : null;
  // Once the "app" searcher finds no OAuth, the sections only an OAuth guide has are left out (Aryan, 13 December 2026).
  const noOauth = events.some((e) => e.kind === "oauth_verdict");
  return <GuideSkeleton head={head} live={live} provider={provider} composio={composio} notice={notice} noOauth={noOauth} />;
}

/** While the run waits for a free slot: one plain line at the top of the guide. */
function QueueNotice({ ahead }: { ahead: number }) {
  return <p className="lv-queue">{ahead === 0 ? "Waiting for a free slot. You are next." : `Waiting for a free slot. ${ahead} ${ahead === 1 ? "guide is" : "guides are"} ahead of this one.`}</p>;
}

/** The guide's sections before the checked guide is read: each fills with the writer's text as it finishes it. */
function GuideSkeleton({ head, live, provider, composio, notice, noOauth = false }: { head: React.ReactNode; live: LiveGuide; provider: string; composio?: React.ReactNode; notice?: React.ReactNode; noOauth?: boolean }) {
  const all: [SectionId, string][] = [
    ["overview", "Overview"],
    ["composio", "Composio"],
    ["prerequisites", "Prerequisites"],
    ["steps", "Steps"],
    ["otherWays", "Alternate methods"],
    ["blockers", "What can block you"],
    ["contacts", "Who to contact"],
    ["unknowns", "What we could not find out"],
  ];
  // The sections a no-OAuth page keeps (see GuideBody).
  const list = noOauth ? all.filter(([id]) => id === "composio" || id === "otherWays" || id === "contacts") : all;
  const steps = draftContent("steps", live.text, provider);
  return (
    <>
      {head}
      {notice}
      <div className="guide-layout">
        <div className="guide-rail">
          <LiveSection live={live} id="facts" title="" rail />
        </div>
        <div className="guide-main">
          {list.map(([id, title]) =>
            id === "composio" ? (
              <LiveSection key={id} live={live} id={id} title={title}>
                {composio}
              </LiveSection>
            ) : (
              <LiveSection key={id} live={live} id={id} title={title} partial={id === "steps" && !!steps}>
                {id === "steps" ? steps : draftContent(id, live.text, provider)}
              </LiveSection>
            ),
          )}
        </div>
      </div>
    </>
  );
}
