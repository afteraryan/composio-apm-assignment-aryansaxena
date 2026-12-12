/**
 * One shared animation clock for the run page. A single requestAnimationFrame loop calls every subscriber with the
 * run time (seconds since the run started) and the robot frame (8 frames a second). Subscribers write to the DOM
 * themselves, so timers, phase fills and robots move without re-rendering React.
 */
export const FRAME_MS = 125;

export type Tick = { t: number; frame: number; now: number };
type Sub = (tick: Tick) => void;

const subs = new Set<Sub>();
let raf = 0;
let source: () => number = () => 0;

/** Where run time comes from: the real clock for a live run, a replay clock in development. */
export function setTimeSource(fn: () => number): void {
  source = fn;
}

export function currentRunTime(): number {
  return source();
}

function loop(now: number) {
  raf = requestAnimationFrame(loop);
  const tick = { t: source(), frame: Math.floor(now / FRAME_MS), now };
  for (const s of subs) s(tick);
}

export function onTick(fn: Sub): () => void {
  subs.add(fn);
  if (!raf && typeof window !== "undefined") raf = requestAnimationFrame(loop);
  return () => {
    subs.delete(fn);
    if (subs.size === 0 && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };
}

/** Set text only when it changed. */
export function setText(el: { textContent: string | null; dataset?: DOMStringMap } | null, v: string): void {
  if (el && el.textContent !== v) el.textContent = v;
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
