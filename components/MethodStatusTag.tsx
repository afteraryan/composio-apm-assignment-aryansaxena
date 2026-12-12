"use client";
/**
 * The one status of a method, from methodStatuses(guide) (lib/guide/walkthrough.ts): green with the robot and tick when
 * it worked, yellow when a company's defence blocked it, grey when neutral, red when it failed. The same chip is used on
 * the run page, the guide page and the evidence page. A "worked" chip that appears while the page is open pops once,
 * the first time it is in view.
 */
import { useEffect, useRef } from "react";
import type { MethodStatus } from "@/lib/guide/walkthrough";
import { AgentVerifiedIcon } from "./EvidenceIcons";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** `plain`: a square like the other chips instead of the robot and tick (the run page, Aryan 12 December 2026). */
export default function MethodStatusTag({ status, pop = false, plain = false }: { status: Pick<MethodStatus, "status" | "label">; pop?: boolean; plain?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const worked = status.status === "worked";
  useEffect(() => {
    const el = ref.current;
    if (!pop || !worked || !el || reduced() || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.intersectionRatio >= 0.9)) return;
        el.classList.add("is-pop");
        io.disconnect();
      },
      { threshold: [0, 0.9, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pop, worked]);
  return (
    <span ref={ref} className="status-chip">
      <span className={`tag tag-status tag-status-${status.status}${plain ? " is-plain" : ""}`}>
        {worked && !plain && <AgentVerifiedIcon small />}
        {status.label}
      </span>
    </span>
  );
}
