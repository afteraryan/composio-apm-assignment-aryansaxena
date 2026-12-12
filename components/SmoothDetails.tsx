"use client";
import { useEffect } from "react";

const EASE = "cubic-bezier(0.2, 0, 0, 1)";

/**
 * Opens and closes every <details> on the site smoothly. A section taller than the window moves only through the part
 * that can be seen, so a list of many screens opens as calmly as a short one. Without this script, or when the reader
 * asks for less motion, sections open at once as usual.
 */
export default function SmoothDetails() {
  useEffect(() => {
    const running = new WeakMap<HTMLDetailsElement, { animation: Animation; opening: boolean }>();

    const onClick = (e: MouseEvent) => {
      const summary = (e.target as Element).closest?.("summary");
      const d = summary?.parentElement;
      if (e.defaultPrevented || !summary || !(d instanceof HTMLDetailsElement)) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      e.preventDefault();

      const now = running.get(d);
      const opening = now ? !now.opening : !d.open;
      let from = d.offsetHeight;
      now?.animation.cancel();
      // Closing from the middle of a long section, with its heading stuck to the top of the window.
      if (!opening && d.getBoundingClientRect().top < 0) window.scrollTo({ top: d.getBoundingClientRect().top + scrollY, behavior: "instant" });

      d.open = true;
      d.toggleAttribute("data-closing", !opening);
      const borders = d.offsetHeight - d.clientHeight;
      const closed = summary.offsetHeight + borders;
      const inView = Math.max(closed, innerHeight - d.getBoundingClientRect().top);
      const full = Math.min(d.offsetHeight, inView);
      from = Math.min(from, inView);
      const to = opening ? full : closed;

      const duration = Math.round(Math.min(340, 180 + Math.abs(to - from) * 0.25));
      const animation = d.animate({ height: [`${from}px`, `${to}px`], overflow: ["clip", "clip"] }, { duration, easing: EASE });
      for (const c of d.children) if (c !== summary) c.animate({ opacity: opening ? [0, 1] : [1, 0] }, { duration: opening ? duration : duration * 0.7, easing: "ease-out", fill: opening ? "none" : "forwards" }).id = "details-fade";
      running.set(d, { animation, opening });
      animation.onfinish = () => {
        running.delete(d);
        if (!opening) d.open = false;
        d.removeAttribute("data-closing");
        for (const c of d.children) for (const a of c.getAnimations()) if (a.id === "details-fade") a.cancel();
      };
    };
    // Images in a closed section load only once it opens, and then push the page down. Start as soon as the reader
    // points at, touches or tabs to the heading, so their height is known when the section opens.
    const loadImages = (e: Event) => {
      const d = (e.target as Element).closest?.("summary")?.parentElement;
      d?.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((img) => (img.loading = "eager"));
    };
    document.addEventListener("click", onClick);
    for (const t of ["pointerover", "focusin"]) document.addEventListener(t, loadImages, { passive: true });
    return () => {
      document.removeEventListener("click", onClick);
      for (const t of ["pointerover", "focusin"]) document.removeEventListener(t, loadImages);
    };
  }, []);
  return null;
}
