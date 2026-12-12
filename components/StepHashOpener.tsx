"use client";
import { useEffect } from "react";

/**
 * Opens the step a link points at (#step-3), so a link to a closed step shows its content. A link to something inside
 * a closed box (#create-by-code, inside an alternate method's box) opens that box.
 */
export default function StepHashOpener() {
  useEffect(() => {
    const open = () => {
      const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      const box = el instanceof HTMLDetailsElement ? el : el?.closest("details");
      if (el && box) {
        box.open = true;
        el.scrollIntoView();
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
