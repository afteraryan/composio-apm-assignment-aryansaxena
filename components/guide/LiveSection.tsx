"use client";
/**
 * One section of the guide on the run page: as on the guide page once it is written, or a placeholder with the agent
 * working on it. Off the run page (`live` null) it renders its children unchanged.
 */
import { useState, type ReactNode } from "react";
import LiveBot from "@/components/run/LiveBot";
import { ClockIcon, DifficultyIcon, DollarIcon, ListIcon } from "@/components/SideIcons";
import type { LiveGuide, SectionId } from "@/lib/run-view/live-guide";

export type { LiveGuide };

const MARK: Partial<Record<string, string>> = { writing: "Being written", written: "Not checked yet", rewriting: "Rewriting", checked: "Checked" };

export function LiveSection({ live, id, title, children, partial, rail }: { live: LiveGuide | null; id: SectionId; title: string; children?: ReactNode; partial?: boolean; rail?: boolean }) {
  // The "Checked" flash plays once; after it ends it is removed, so hiding and showing the guide does not replay it.
  const [flashed, setFlashed] = useState(false);
  if (!live) return <>{children}</>;
  const v = live.sections[id];
  if (!v || v.state === "final") return <>{children}</>;
  if (v.state === "hidden") return null;
  const content = !!children && (v.state === "written" || v.state === "checked" || (v.state === "writing" && !!partial));
  const mark = MARK[v.state];
  // The agent line and the mark sit in the section's header row, on the right of its heading.
  const showMark = !!mark && !(v.state === "checked" && flashed);
  const right =
    v.line || showMark ? (
      <span className="lv-head-r">
        {v.line && (
          <span className={`lv-line${v.idle || v.quiet ? " idle" : ""}`} title={v.line}>
            {/* A run that stopped has no agent at work on this section: no robot. The robot stays mounted when the
                sentence changes; only the text is keyed, so a new sentence fades in softly and the robot does not blink. */}
            {v.state !== "stopped" && <LiveBot tool={v.tool} state={v.idle ? "wait" : "live"} small />}
            <span key={v.line} className="lv-line-t">{v.line}</span>
          </span>
        )}
        {showMark && (
          <span key={v.state} className={`lv-mark${v.state === "checked" ? " flash" : ""}`} onAnimationEnd={(e) => v.state === "checked" && e.animationName === "lv-flash" && setFlashed(true)}>
            {v.state === "checked" ? "✓ Checked" : mark}
          </span>
        )}
      </span>
    ) : null;
  if (rail) {
    // The sidebar's facts are worked out by code once the guide is checked: a skeleton until then.
    if (content) return <div className={`lv-sec is-${v.state}`}>{children}</div>;
    return (
      <div className={`guide-side lv-rail${v.still ? " lv-still" : ""}`} aria-label={v.state === "stopped" ? "Facts, not worked out: the run stopped" : "Facts, not ready yet"}>
        <div className="side-block">
          <p className="side-label">
            <ClockIcon /> Time
          </p>
          <i className="lv-bar" />
          <i className="lv-bar short" />
        </div>
        <div className="side-block">
          <span className="side-label">
            <DifficultyIcon /> Difficulty
          </span>
          <i className="lv-bar short" />
        </div>
        <div className="side-block">
          <span className="side-label">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/composio-icon.svg" alt="" width={16} height={16} /> Composio
          </span>
          <i className="lv-bar short" />
        </div>
        <div className="side-block">
          <p className="side-label">
            <DollarIcon /> Cost
          </p>
          <i className="lv-bar" />
        </div>
        <div className="side-block side-last">
          <p className="side-label">
            <ListIcon /> On this page
          </p>
          <i className="lv-bar" />
          <i className="lv-bar" />
          <i className="lv-bar short" />
        </div>
      </div>
    );
  }
  return (
    <section className={`lv-sec is-${v.state}${content ? "" : " is-empty"}${flashed ? " flashed" : ""}${right ? " has-r" : ""}${v.still ? " lv-still" : ""}`} aria-busy={!content && !v.still}>
      {content ? (
        <>
          {right}
          {children}
        </>
      ) : (
        <div className="lv-sec-h">
          <h2 className="lv-h2">{title}</h2>
          {right}
        </div>
      )}
      {/* A section the run stopped before has no placeholder: nothing more will come. */}
      {!content && v.state !== "stopped" && (
        <div className="lv-skel" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      )}
    </section>
  );
}
