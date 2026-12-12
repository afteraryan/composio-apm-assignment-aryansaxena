"use client";
import { useState, type ReactNode } from "react";

/**
 * Shows all guides, or only the agent-friendly ones. The tiles are rendered on the server; CSS hides the tiles without
 * data-agent-friendly when the second button is pressed (see .library-filter-list).
 */
export default function LibraryFilter({ children }: { children: ReactNode }) {
  const [show, setShow] = useState<"all" | "agent">("all");
  return (
    <>
      <div className="proof-filter library-filter" role="group" aria-label="Show guides">
        <button type="button" aria-pressed={show === "all"} onClick={() => setShow("all")}>
          All guides
        </button>
        <button type="button" aria-pressed={show === "agent"} onClick={() => setShow("agent")}>
          Agent-friendly only
        </button>
      </div>
      <div className="library-filter-list" data-show={show}>
        {children}
      </div>
    </>
  );
}
