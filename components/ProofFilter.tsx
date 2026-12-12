"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { EvidenceIcon, type EvidenceIconName } from "./EvidenceIcons";
import { DISPLAY_TEXT, type DisplayLabel } from "@/lib/guide/display-label";

const ICON: Record<DisplayLabel, EvidenceIconName> = {
  quote_supports: "quote",
  quote_goes_further: "quote",
  quote_not_checked: "quote",
  endpoint_checked: "web",
  source_cited: "missing",
  unverified: "unverified",
};

/**
 * Filters the list of proofs by label. The list itself is rendered on the server; CSS hides the entries that do not
 * have the chosen label (see .proof-groups). A link to an entry (#proof-8) or to the corrections always shows its
 * target: it opens the section the target is in, and clears the filter when the filter hides it.
 */
export default function ProofFilter({ total, labels, children }: { total: number; labels: { label: DisplayLabel; count: number }[]; children: ReactNode }) {
  const [show, setShow] = useState<DisplayLabel | "all">("all");
  const list = useRef<HTMLDivElement>(null);

  /** Fade the list out, swap it, and let the new one rise in. */
  const change = async (key: DisplayLabel | "all") => {
    if (key === show) return;
    const el = list.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return setShow(key);
    el.getAnimations().forEach((a) => a.cancel());
    const out = el.animate({ opacity: [1, 0] }, { duration: 110, easing: "ease-out", fill: "forwards" });
    // Canceled when another label is chosen at once: that choice takes over.
    if (!(await out.finished.catch(() => null))) return;
    flushSync(() => setShow(key));
    out.cancel();
    el.animate({ opacity: [0, 1], transform: ["translateY(8px)", "none"] }, { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  };

  useEffect(() => {
    const reveal = (hash: string) => {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!el) return;
      const section = el.closest("details");
      if (section) section.open = true;
      if (el.getClientRects().length === 0) flushSync(() => setShow("all"));
      el.scrollIntoView();
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.('a[href^="#"]');
      // After the browser's own jump, which cannot reach an entry that is still hidden.
      if (a) setTimeout(() => reveal(a.getAttribute("href")!));
    };
    const onHash = () => reveal(location.hash);
    if (location.hash) onHash();
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const option = (key: DisplayLabel | "all", text: string, count: number) => (
    <button key={key} type="button" aria-pressed={show === key} onClick={() => void change(key)}>
      <EvidenceIcon name={key === "all" ? "claims" : ICON[key]} size={12} /> {text.charAt(0).toUpperCase() + text.slice(1)} <span>{count}</span>
    </button>
  );
  return (
    <>
      <div className="proof-filter" role="group" aria-label="Show claims by label">
        {option("all", "All", total)}
        {labels.map((l) => option(l.label, DISPLAY_TEXT[l.label], l.count))}
      </div>
      <div ref={list} className="proof-groups" data-show={show}>
        {children}
      </div>
    </>
  );
}
