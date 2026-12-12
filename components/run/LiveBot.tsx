"use client";
/**
 * One agent robot outside the run drawers: the same pixel robot (Robot.tsx), moved by the shared clock. Used beside
 * the agent lines in the guide pane, in the run column's header and in the collapsed run bar.
 */
import { useEffect, useRef } from "react";
import { Robot, bindBot, botFrame } from "./Robot";
import { onTick, reducedMotion } from "./clock";
import type { LiveTool } from "@/lib/run-view/live-guide";

export default function LiveBot({ tool, state, small }: { tool: LiveTool; state: "live" | "wait" | "done"; small?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const svg = ref.current?.querySelector("svg");
    if (!svg) return;
    const b = bindBot(svg as SVGSVGElement, Math.floor(Math.random() * 8));
    b.live = state === "live";
    b.toolWant = state === "live" ? tool : "none";
    return onTick(({ frame }) => botFrame(b, frame, reducedMotion()));
  }, [tool, state]);
  return (
    <span ref={ref} className={`lv-bot is-${state}${small ? " small" : ""}`} aria-hidden="true">
      <Robot />
    </span>
  );
}
