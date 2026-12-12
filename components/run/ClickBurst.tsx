"use client";
/**
 * A click burst: a few short strokes shoot out from the click point and fade, and the element presses in and springs
 * back. Drawn in a fixed overlay on <body> that takes no pointer events, cannot be clipped by any card, and is removed
 * when it ends. Only transform and opacity are animated (Web Animations API), so it runs on the compositor.
 *
 * BurstLink is a real link (anchor with href). Only an unmodified primary click is held back for a moment so the burst
 * is seen before the page changes; middle, Ctrl, Cmd, Shift and Alt clicks and the context menu stay native.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { reducedMotion } from "./clock";

const LIGHT = "rgba(236, 236, 236, .95)";
const OUTLINE = "rgba(0, 0, 0, .7)";
const DURATION = 450;
const STEPS = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1].map((u) => ({ u, e: 1 - Math.pow(1 - u, 3), o: u <= 0.35 ? 1 : Math.max(0, 1 - Math.pow((u - 0.35) / 0.65, 1.6)) }));

export type BurstOptions = { accent?: string; count?: number };

/** Plays one burst centred on a point in viewport coordinates. Does nothing when reduced motion is asked for. */
export function playBurst(x: number, y: number, { accent = "#7fc495", count = 11 }: BurstOptions = {}): void {
  if (typeof document === "undefined" || reducedMotion()) return;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.dataset.clickBurst = "";
  host.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483000;transform:translate(${x}px,${y}px)`;
  // Two or three strokes take the accent colour, spread around the circle.
  const first = Math.floor(Math.random() * count);
  const greens = new Set([first, (first + Math.round(count / 2)) % count]);
  if (Math.random() < 0.5) greens.add((first + Math.round(count / 4)) % count);
  const anims: Animation[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 360 + (Math.random() - 0.5) * 22;
    const len = 10 + Math.random() * 4;
    const travel = 22 + Math.random() * 6;
    const ray = document.createElement("span");
    ray.style.cssText = `position:absolute;left:0;top:-1px;width:${len.toFixed(1)}px;height:2px;border-radius:1px;background:${greens.has(i) ? accent : LIGHT};box-shadow:0 0 0 .75px ${OUTLINE};transform-origin:0 50%;will-change:transform,opacity`;
    host.appendChild(ray);
    const at = (r: number, s: number) => `rotate(${angle.toFixed(1)}deg) translateX(${r.toFixed(1)}px) scaleX(${s.toFixed(3)})`;
    // Position follows a cubic ease-out, sampled into keyframes; the stroke shortens with it and fades in the second half.
    const frames = STEPS.map(({ u, e, o }) => ({ transform: at(10 + travel * e, 1 - 0.75 * e), opacity: o, offset: u }));
    anims.push(ray.animate(frames, { duration: DURATION + Math.random() * 40, easing: "linear", fill: "forwards" }));
  }
  document.body.appendChild(host);
  let gone = false;
  const remove = () => {
    if (gone) return;
    gone = true;
    host.remove();
  };
  Promise.all(anims.map((a) => a.finished)).then(remove, remove);
  // If the tab is hidden and animations never finish, the overlay still goes.
  setTimeout(remove, DURATION + 400);
}

/** Presses an element in (scale and a brief dim), holds, and springs back. */
export function playPress(el: HTMLElement, holdMs = 220): void {
  if (reducedMotion()) return;
  const total = holdMs + 160;
  el.animate(
    [
      { transform: "scale(1)", opacity: 1 },
      { transform: "scale(.97)", opacity: 0.82, offset: 70 / total },
      { transform: "scale(.97)", opacity: 0.88, offset: holdMs / total },
      { transform: "scale(1.012)", opacity: 1, offset: (holdMs + 90) / total },
      { transform: "scale(1)", opacity: 1 },
    ],
    { duration: total, easing: "ease-out" },
  );
}

/** Centre of the element for keyboard activation, the pointer otherwise. */
function originOf(e: MouseEvent<HTMLElement>): { x: number; y: number } {
  if (e.detail === 0 || (e.clientX === 0 && e.clientY === 0)) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: e.clientX, y: e.clientY };
}

const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

type BurstLinkProps = { href: string; className?: string; children: ReactNode; delayMs?: number } & BurstOptions;

/** A link that plays the burst and, for a plain click, navigates about a quarter second later. */
export function BurstLink({ href, className, children, delayMs = 240, accent, count }: BurstLinkProps) {
  const router = useRouter();
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onClick = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      if (pending.current) {
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented || reducedMotion()) return;
      const { x, y } = originOf(e);
      playBurst(x, y, { accent, count });
      // Modified clicks open a tab or window natively, at once.
      if (!plainClick(e)) return;
      e.preventDefault();
      pending.current = true;
      playPress(e.currentTarget, delayMs);
      timer.current = setTimeout(() => {
        timer.current = null;
        pending.current = false;
        router.push(href);
      }, delayMs);
    },
    [accent, count, delayMs, href, router],
  );

  // A middle click opens a new tab natively; the burst still shows.
  const onAuxClick = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.button === 1 && !reducedMotion()) playBurst(e.clientX, e.clientY, { accent, count });
    },
    [accent, count],
  );

  return (
    <Link className={className} href={href} onClick={onClick} onAuxClick={onAuxClick}>
      {children}
    </Link>
  );
}
