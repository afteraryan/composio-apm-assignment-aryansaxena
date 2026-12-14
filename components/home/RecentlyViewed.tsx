"use client";
/**
 * The guides this browser opened last, as a row of small links above the library. Shows nothing until a guide has been
 * opened. The links are rendered on the server; this only picks and orders them.
 */
import { useEffect, useState, type ReactNode } from "react";
import { RECENT_EVENT, readRecent } from "./recent";

export default function RecentlyViewed({ links }: { links: Record<string, ReactNode> }) {
  const [slugs, setSlugs] = useState<string[]>([]);
  useEffect(() => {
    const load = () => setSlugs(readRecent().filter((s) => s in links));
    load();
    window.addEventListener(RECENT_EVENT, load);
    window.addEventListener("storage", load);
    return () => {
      window.removeEventListener(RECENT_EVENT, load);
      window.removeEventListener("storage", load);
    };
  }, [links]);
  if (slugs.length === 0) return null;
  return (
    <section className="recent" aria-labelledby="recent-h">
      <h2 id="recent-h" className="recent-h">
        Recently viewed
      </h2>
      <ul className="recent-list">
        {slugs.map((s) => (
          <li key={s}>{links[s]}</li>
        ))}
      </ul>
    </section>
  );
}
