"use client";
import { useEffect } from "react";

/**
 * Marks the section the reader is in, in the sidebar's "On this page" list, with aria-current="true".
 * The current section is the last one whose heading has passed the top of the window; at the very top of the
 * page it is the first, at the very bottom the last. Headings are watched with an IntersectionObserver.
 */
export default function SideNavCurrent() {
  useEffect(() => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".side-nav a[href^='#']")];
    const pairs = links
      .map((a) => ({ a, h: document.getElementById(decodeURIComponent(a.hash.slice(1))) }))
      .filter((p): p is { a: HTMLAnchorElement; h: HTMLElement } => p.h !== null);
    if (pairs.length === 0) return;
    const LINE = 24; // a heading counts as passed once its top is above this line (a little below scroll-margin-top)
    let frame = 0;
    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      let current = 0;
      if (window.scrollY + window.innerHeight >= doc.scrollHeight - 2) current = pairs.length - 1;
      else pairs.forEach((p, i) => { if (p.h.getBoundingClientRect().top <= LINE) current = i; });
      pairs.forEach((p, i) => {
        if (i === current) p.a.setAttribute("aria-current", "true");
        else p.a.removeAttribute("aria-current");
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    // Fires whenever a heading crosses the line near the top of the window.
    const io = new IntersectionObserver(schedule, { rootMargin: `-${LINE}px 0px 0px 0px`, threshold: [0, 1] });
    pairs.forEach((p) => io.observe(p.h));
    // The page end has no heading crossing, so the scroll position is checked too.
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    update();
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
