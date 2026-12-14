"use client";
import { useEffect } from "react";
import { addRecent } from "./recent";
import { track } from "@/lib/analytics/client";

/**
 * Remembers in this browser that the guide was opened, for "Recently viewed" on the home page, and counts the visit as
 * "guide_opened" when analytics is on. Renders nothing.
 */
export default function RecordVisit({ slug }: { slug: string }) {
  useEffect(() => {
    addRecent(slug);
    track("guide_opened", { app_slug: slug });
  }, [slug]);
  return null;
}
