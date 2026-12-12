"use client";
/**
 * The walkthrough player, the same on the run page and the guide page: one method's frames (a screenshot, or a short
 * block of text) in a native horizontal scroller. Two arrow buttons that never move, then a position counter. Keyboard
 * arrows and swipes move it too. Every frame shows its screenshot or text in the same 16:9 box (text scrolls inside), and
 * the scroller is as tall as its tallest frame, so moving between frames never changes the player's height. A player
 * with one text frame and nothing else is as tall as its text, up to 240px. A screenshot opens large in the page.
 * A live player follows the newest frame unless the viewer went back to an earlier one.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import ImageLink from "./ImageViewer";
import { Mark } from "./run/RunIcons";
import { posGo, posOnFrames, startPos, type PlayerPos } from "@/lib/run-view/walkthrough";

export type PlayerFrame = {
  key: string;
  /** Screenshot address, or null for a text frame. */
  src: string | null;
  /** The text block of a frame with no screenshot. */
  output: string | null;
  /** The frame's heading: a step or an address. Empty when the method's title already says it: only the tag shows. */
  label: string;
  /** A neutral result word, shown as a tag. Frames are never green: a method's result is its status chip. */
  tag?: string | null;
  /** One plain line under the frame. */
  text?: string | null;
  /** The proof number on the evidence page. */
  proof?: { href: string; n: number } | null;
  /** True when the frame arrived while the page was open: it fades in. */
  enter?: boolean;
};

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function WalkPlayer({ frames, label, live = false, waiting = false }: { frames: PlayerFrame[]; label: string; live?: boolean; waiting?: boolean }) {
  const count = frames.length;
  const slots = count + (waiting ? 1 : 0);
  const [pos, setPos] = useState<PlayerPos>(() => startPos(count, live));
  // New frames: follow them, unless the viewer went back (adjusted during render, so the newest frame shows at once).
  const [seen, setSeen] = useState(count);
  if (seen !== count) {
    setSeen(count);
    setPos(posOnFrames(pos, count));
  }
  const index = Math.min(pos.index, Math.max(0, slots - 1));
  const go = (i: number) => setPos(posGo(i, count, slots, live));

  const scroller = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A move made by code must not be read back as a swipe while it glides; frames arriving or leaving jump at once.
  const byCode = useRef(false);
  const lastSlots = useRef(slots);

  // Keep the scroller on the current frame. The first placement is instant; later moves glide unless motion is reduced.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const left = index * el.clientWidth;
    const framesChanged = lastSlots.current !== slots;
    lastSlots.current = slots;
    if (Math.abs(el.scrollLeft - left) < 2) {
      placed.current = true;
      return;
    }
    byCode.current = true;
    el.scrollTo({ left, behavior: placed.current && !framesChanged && !reduced() ? "smooth" : "auto" });
    placed.current = true;
  }, [index, slots]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);

  // A swipe or a native scroll: once it settles, the frame in view becomes the current one.
  const onScroll = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const el = scroller.current;
      if (!el || !el.clientWidth) return;
      if (byCode.current) {
        byCode.current = false;
        // A code move that ended between frames (the scroller changed under it) is put back on the current frame.
        const left = index * el.clientWidth;
        if (Math.abs(el.scrollLeft - left) >= 2) el.scrollTo({ left, behavior: "auto" });
        return;
      }
      const i = Math.round(el.scrollLeft / el.clientWidth);
      if (i !== index) go(i);
    }, 120);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (slots < 2) return;
    e.preventDefault();
    go(index + (e.key === "ArrowRight" ? 1 : -1));
  };

  if (slots === 0) return null;
  const soloText = count === 1 && !waiting && !frames[0].src;
  return (
    <div className={`wp${soloText ? " wp-solo-text" : ""}`} role="region" aria-roledescription="carousel" aria-label={label} tabIndex={0} onKeyDown={onKey}>
      <div className="wp-frames" ref={scroller} onScroll={onScroll}>
        {frames.map((f, i) => (
          <Frame key={f.key} f={f} at={i + 1} of={slots} current={i === index} />
        ))}
        {waiting && (
          <div className="wp-frame" role="group" aria-label="Waiting for the next page" aria-hidden={index !== count}>
            <div className="wp-fh">
              <span className="wp-label">Next page</span>
            </div>
            <div className="wp-pic wp-wait">
              <Mark state="live" />
              <span>Waiting for the next page</span>
            </div>
          </div>
        )}
      </div>
      {slots > 1 && (
        <div className="wp-ctl">
          <button type="button" className="wp-arrow" aria-label="Previous frame" disabled={index <= 0} onClick={() => go(index - 1)}>
            <Arrow back />
          </button>
          <button type="button" className="wp-arrow" aria-label="Next frame" disabled={index >= slots - 1} onClick={() => go(index + 1)}>
            <Arrow />
          </button>
          <span className="wp-count" aria-live="polite">
            {index + 1} / {slots}
          </span>
        </div>
      )}
    </div>
  );
}

function Frame({ f, at, of, current }: { f: PlayerFrame; at: number; of: number; current: boolean }) {
  const [appear] = useState(!!f.enter);
  return (
    <div className={`wp-frame${appear ? " enter" : ""}`} role="group" aria-roledescription="frame" aria-label={f.label ? `${at} of ${of}: ${f.label}` : `${at} of ${of}`} aria-hidden={!current}>
      {/* No heading row at all when the frame has nothing to say in it. */}
      {(f.label || f.proof || f.tag) && (
        <div className="wp-fh">
          {(f.label || f.proof) && (
            <span className="wp-label" title={f.label || undefined}>
              {f.label}
              {f.proof && (
                <sup className="ref">
                  <a href={f.proof.href} aria-label={`Proof ${f.proof.n}`} tabIndex={current ? 0 : -1}>
                    {f.proof.n}
                  </a>
                </sup>
              )}
            </span>
          )}
          {f.tag ? <span className="tag tag-walk">{f.tag}</span> : null}
        </div>
      )}
      {f.src ? (
        <ImageLink className="wp-pic wp-shot" src={f.src} alt={`What our agent saw${f.label ? `: ${f.label}` : ""}`} tabIndex={current ? 0 : -1} label={`Open the screenshot large${f.label ? `: ${f.label}` : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={f.src} alt={`What our agent saw${f.label ? `: ${f.label}` : ""}`} loading="eager" />
        </ImageLink>
      ) : (
        <pre className="wp-pic wp-out" tabIndex={current ? 0 : -1}>
          {f.output ?? "Nothing came back."}
        </pre>
      )}
      {f.text && <p className="wp-text">{f.text}</p>}
    </div>
  );
}

const Arrow = ({ back = false }: { back?: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={back ? "M10 3.5L5.5 8l4.5 4.5" : "M6 3.5L10.5 8 6 12.5"} />
  </svg>
);
