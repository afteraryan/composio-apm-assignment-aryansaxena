import { notFound } from "next/navigation";
import RecordVisit from "@/components/home/RecordVisit";
import { readGuide } from "@/lib/guide/store";
import { NotFoundCard } from "@/components/run/NoResultCard";
import RunView from "@/components/run/RunView";
import GuideBody from "@/components/guide/GuideBody";
import { noResultOf, shownName } from "@/lib/guide/no-result";
import { outcomeOf } from "@/lib/guide/outcome";
import { activeRunForSlug } from "@/lib/agent/run";
import { runProps } from "@/lib/run-view/run-props";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const g = await readGuide(slug).catch(() => null);
  if (g && outcomeOf(g) === "provider_not_found") return { title: `No app called ${shownName(g.input, g.provider.name)} was found` };
  if (!g) return { title: activeRunForSlug(slug) ? "Research in progress - OAuth setup guides" : "Guide not found" };
  // Points agents that open this page to the guide's Markdown version (lib/guide/agent-view.ts).
  return { title: `${g.provider.name} OAuth app setup guide`, alternates: { types: { "text/markdown": `/guides/${g.slug}.md` } } };
}

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The one page of a guide (Aryan, 12 December 2026): the guide, with its run in a sidebar at the left edge. There is no
 * separate run page; /runs/<runId> forwards here.
 *  - A run still going for this app, or a run started by a search (?run=<runId>): the sidebar is open.
 *  - A finished guide: the sidebar is minimized to its rail; one click opens it.
 *  - A guide whose run log is not on this server (library guides on the live site): the guide alone, no sidebar.
 */
export default async function GuidePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  const { slug } = await params;
  const asked = one((await searchParams).run) ?? null;
  const raw = await readGuide(slug).catch(() => null);
  const running = activeRunForSlug(slug);
  const runId = asked ?? running ?? raw?.runId ?? null;
  const shown = runId ? await runProps(runId).catch(() => null) : null;
  if (shown?.run) {
    const open = !!asked || shown.run.status === "running";
    return (
      <>
        {raw && <RecordVisit slug={slug} />}
        <RunView runId={shown.run.runId} input={shown.run.input} initialEvents={shown.events} result={shown.result} walk={shown.walk} startOpen={open} savedGuide={shown.run.status === "running" ? null : raw} />
      </>
    );
  }
  if (!raw) notFound();
  if (outcomeOf(raw) === "provider_not_found") return <NotFoundCard typed={shownName(raw.input, raw.provider.name)} data={noResultOf(raw)} headingLevel={1} />;
  return (
    <>
      <RecordVisit slug={slug} />
      <GuideBody raw={raw} />
    </>
  );
}
