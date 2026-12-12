"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Proof, { type ProofClaim } from "./Proof";
import EvidenceTag from "./EvidenceTag";

export type RefItem = { n: number; claim: ProofClaim; details: { label: string; text: string }[] };

type Open = { n: number; button: HTMLAnchorElement };
type Ctx = { evidenceHref: string; known: Set<number>; weak: Set<number>; claims: Map<number, ProofClaim>; openN: number | null; toggle: (n: number, button: HTMLAnchorElement) => void };
const RefsContext = createContext<Ctx | null>(null);

const WIDTH = 400;
const EDGE = 12;

/** Holds the proofs of one guide and shows one of them at a time in a box beside the number that was clicked. */
export function RefsProvider({ items, evidenceHref, children }: { items: RefItem[]; evidenceHref: string; children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const item = open && items.find((i) => i.n === open.n);

  /** Fade the box out, then remove it, unless another number was opened meanwhile. */
  const close = useCallback((o: Open) => {
    const done = () => setOpen((cur) => (cur === o ? null : cur));
    if (!box.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    box.current.animate({ opacity: [1, 0], transform: ["none", "translateY(-4px)"] }, { duration: 110, easing: "ease-out", fill: "forwards" }).finished.then(done, done);
  }, []);
  const toggle = (n: number, button: HTMLAnchorElement) => (open?.button === button ? close(open) : setOpen({ n, button }));

  // Under the number, kept inside the window; above it when there is no room below. Page coordinates, so it scrolls along.
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const place = () => {
      const b = open.button.getBoundingClientRect();
      const h = box.current!.offsetHeight;
      const w = box.current!.offsetWidth;
      const view = document.documentElement.clientWidth;
      const left = Math.max(EDGE, Math.min(b.left - 24, view - w - EDGE));
      const below = b.bottom + 8;
      const top = below + h > window.innerHeight - EDGE && b.top - h - 8 > EDGE ? b.top - h - 8 : below;
      setPos({ left: left + window.scrollX, top: top + window.scrollY });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    box.current?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !open.button.contains(t)) close(open);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close(open);
      open.button.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  const weak = new Set(items.filter((i) => i.claim.evidence.label === "unverified").map((i) => i.n));
  return (
    <RefsContext.Provider value={{ evidenceHref, known: new Set(items.map((i) => i.n)), weak, claims: new Map(items.map((i) => [i.n, i.claim])), openN: open?.n ?? null, toggle }}>
      {children}
      {open &&
        item &&
        createPortal(
          <div key={item.n} ref={box} className="ref-pop" role="dialog" aria-label={`Proof ${item.n}`} tabIndex={-1} style={{ width: `min(${WIDTH}px, calc(100vw - ${2 * EDGE}px))`, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden" }}>
            <Proof claim={item.claim} details={item.details} />
            <Link className="ref-more" href={`${evidenceHref}#proof-${item.n}`}>
              See all the proof for this guide
            </Link>
          </div>,
          document.body,
        )}
    </RefsContext.Provider>
  );
}

/** A tiny proof number in the text. Shows nothing outside a guide page or when the number has no proof. */
export function Ref({ n }: { n: number }) {
  const ctx = useContext(RefsContext);
  if (!ctx?.known.has(n)) return null;
  const weak = ctx.weak.has(n);
  return (
    <sup className="ref">
      {/* A link, not a button: it stays on the line of the word before it, and works before the page's script loads. */}
      <a
        href={`${ctx.evidenceHref}#proof-${n}`}
        className={weak ? "ref-weak" : undefined}
        aria-label={`Proof ${n}${weak ? ", unverified" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={ctx.openN === n}
        onClick={(e) => {
          // A number can sit in the row that opens a blocker: clicking it must not open or close the row.
          e.stopPropagation();
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          ctx.toggle(n, e.currentTarget);
        }}
      >
        {n}
      </a>
      {/* On hover, the claim's evidence tag: the same tag its proof box shows. */}
      {ctx.claims.get(n) && (
        <span className="ref-hover" aria-hidden="true">
          <EvidenceTag claim={ctx.claims.get(n)!} />
        </span>
      )}
    </sup>
  );
}

/** Numbers of claims that no sentence points to, listed at the end of a step or blocker. */
export function RefLine({ numbers }: { numbers: number[] }) {
  if (numbers.length === 0) return null;
  return (
    <p className="ref-line">
      <span className="label">Sources:</span>
      {numbers.map((n) => (
        <Ref key={n} n={n} />
      ))}
    </p>
  );
}
