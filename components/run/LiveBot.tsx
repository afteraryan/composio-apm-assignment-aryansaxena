"use client";
/**
 * One agent robot outside the run drawers: the same pixel robot (Robot.tsx), moved by the shared clock. Used beside
 * the agent lines in the guide pane, in the run column's header and in the collapsed run bar.
 */
import { useEffect, useRef } from "react";
import { Robot, bindBot, botFrame, type BotState } from "./Robot";
import { onTick, reducedMotion } from "./clock";
import type { LiveTool } from "@/lib/run-view/live-guide";

export default function LiveBot({ tool, state, small }: { tool: LiveTool; state: "live" | "wait" | "done"; small?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const bot = useRef<BotState | null>(null);
  // Bound once for the robot's life: a new tool or state only changes what it holds, so it keeps its step and does
  // not jump or blink when the agent's sentence changes.
  useEffect(() => {
    const svg = ref.current?.querySelector("svg");
    if (!svg) return;
    const b = bindBot(svg as SVGSVGElement, Math.floor(Math.random() * 8));
    bot.current = b;
    const off = onTick(({ frame }) => botFrame(b, frame, reducedMotion()));
    return () => {
      off();
      bot.current = null;
    };
  }, []);
  useEffect(() => {
    const b = bot.current;
    if (!b) return;
    b.live = state === "live";
    b.toolWant = state === "live" ? tool : "none";
  }, [tool, state]);
  return (
    <span ref={ref} className={`lv-bot is-${state}${small ? " small" : ""}`} aria-hidden="true">
      <Robot />
    </span>
  );
}
