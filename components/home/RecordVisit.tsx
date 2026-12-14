"use client";
import { useEffect } from "react";
import { addRecent } from "./recent";

/** Remembers in this browser that the guide was opened, for "Recently viewed" on the home page. Renders nothing. */
export default function RecordVisit({ slug }: { slug: string }) {
  useEffect(() => addRecent(slug), [slug]);
  return null;
}
