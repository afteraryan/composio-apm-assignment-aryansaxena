"use client";
/**
 * The two finished results that are not a setup guide, in the slot where "Your guide is ready" appears:
 *  - NotFoundCard: the research found no app by the typed name (amber).
 *  - NoOauthCard: the app is real but has no OAuth app to register (slate blue).
 * The guide address of a not-found record shows the run view with this card; if that run's events cannot be loaded, it
 * shows this card alone, so the card carries its own styles.
 */
import "./no-result.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type MouseEvent, type ReactNode } from "react";
import type { NoResultData } from "@/lib/guide/no-result";
import { startHref } from "@/lib/ui/start-run";
import { Dots } from "@/components/SearchBox";
import { BurstLink, playBurst, playPress } from "./ClickBurst";

const AMBER = "#dfb35f";
const SLATE = "#93a9c7";
/** The home page, with the search field focused. */
export const SEARCH_HREF = "/?focus=search";

/** A question mark on the Pixelarticons 24 unit grid (2 unit strokes, square corners). */
const UnknownIcon = () => (
  <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M8 4h8v2H8zM6 6h2v4H6zm10 0h2v4h-2zm-4 4h4v2h-4zm-2 2h2v4h-2zm0 6h2v2h-2z" />
  </svg>
);

/** A small text button that opens a panel placed anywhere (the panel is rendered by Collapse). */
function useToggle() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = (label: string) => (
    <button type="button" className="nr-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
      {label}
      <svg className="nr-chev" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 6l4 4 4-4" />
      </svg>
    </button>
  );
  const panel = (children: ReactNode) => (
    <div className={`nr-collapse${open ? " open" : ""}`} id={id}>
      <div inert={!open}>{children}</div>
    </div>
  );
  return { button, panel };
}

/** "Research <name>": starts a run the way the home search does, with the same "Starting" state and messages. */
function ResearchButton({ name, onError }: { name: string; onError: (m: string | null) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  function go(e: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const kb = e.detail === 0;
    playBurst(kb ? r.left + r.width / 2 : e.clientX, kb ? r.top + r.height / 2 : e.clientY, { accent: AMBER });
    playPress(el, 200);
    onError(null);
    setBusy(true);
    router.push(startHref(name));
  }
  return (
    <button type="button" className={`nr-btn nr-primary${busy ? " is-pending" : ""}`} onClick={go} disabled={busy} aria-busy={busy}>
      {/* Both labels share one cell, so the button keeps its width while it says "Starting". */}
      <span className="nr-swap">
        <span className={busy ? "off" : undefined}>Research {name}</span>
        <span className={busy ? undefined : "off"} aria-hidden={!busy}>
          Starting
          <Dots />
        </span>
      </span>
    </button>
  );
}

type NotFoundProps = {
  /** The name to show: what the person typed. */
  typed: string;
  /** One sentence of what was done, built from the run's real counts. None when the run's events are not at hand. */
  summary?: string;
  data: NoResultData | null;
  arrive?: boolean;
  /** 1 where the card is the whole page (the guide address), 2 under the run page's own heading. */
  headingLevel?: 1 | 2;
};

export function NotFoundCard({ typed, summary, data, arrive, headingLevel = 2 }: NotFoundProps) {
  const H = headingLevel === 1 ? "h1" : "h2";
  const [error, setError] = useState<string | null>(null);
  const check = useToggle();
  const similar = data?.similar ?? [];
  const best = similar[0];
  const next = data?.next ?? [];
  const live = arrive ? { "aria-live": "polite" as const } : {};
  return (
    <section className={`nr nr-amber${arrive ? " arrive" : ""}`} aria-labelledby="nr-title" {...live}>
      <div className="nr-top">
        <span className="nr-tile">
          <UnknownIcon />
        </span>
        <div className="nr-head">
          <H id="nr-title" className="nr-title">
            We could not find an app called {typed}
          </H>
          {summary && <p className="nr-sum">{summary}</p>}
        </div>
      </div>

      {best && (
        <div className="nr-mean">
          <div className="nr-mean-text">
            <span className="nr-mean-k">Did you mean</span>
            <span className="nr-mean-name">{best.name}</span>
            {best.why && <span className="nr-mean-why">{best.why}</span>}
          </div>
          <ResearchButton name={best.name} onError={setError} />
        </div>
      )}
      {error && (
        <p className="nr-error" role="alert">
          {error}
        </p>
      )}

      <div className="nr-actions">
        <Link className={`nr-btn ${best ? "nr-secondary" : "nr-primary"}`} href={SEARCH_HREF}>
          Search for another app
        </Link>
        {next.length > 0 && check.button("What to check")}
      </div>
      {next.length > 0 &&
        check.panel(
          <ol className="nr-next">
            {next.map((n, i) => (
              <li key={i}>
                <span className="nr-next-q">{n.title}</span>
                {(n.ask || n.look) && (
                  <span className="nr-next-how">
                    {n.ask && <>Ask: {n.ask}. </>}
                    {n.look && <>Look: {n.look}.</>}
                  </span>
                )}
              </li>
            ))}
          </ol>,
        )}
    </section>
  );
}

export function NoOauthCard({ name, logo, slug, took, arrive }: { name: string; logo: ReactNode; slug: string | null; took: string; arrive?: boolean }) {
  return (
    <section className={`nr nr-slate${arrive ? " arrive" : ""}`} aria-labelledby="nr-title" aria-live="polite">
      <div className="nr-top">
        {logo}
        <div className="nr-head">
          <h2 id="nr-title" className="nr-title">
            {name} has no OAuth app to register
          </h2>
          <p className="nr-sum">{took}</p>
        </div>
      </div>
      <p className="nr-body">
        {name} does not let outside apps ask its users for access through OAuth, so there is nothing to register. The guide lists the other ways to connect.
      </p>
      <div className="nr-actions">
        {slug && (
          <BurstLink className="nr-btn nr-primary" href={`/guides/${slug}`} accent={SLATE}>
            Open the guide
          </BurstLink>
        )}
        <Link className="nr-btn nr-secondary" href={SEARCH_HREF}>
          Search for another app
        </Link>
      </div>
    </section>
  );
}
