"use client";
import { useState } from "react";

/**
 * A value or code the developer pastes somewhere, in a box with a copy icon in the top right.
 * With several tabs (Python, TypeScript, API), the icon copies the tab that is shown.
 * The icon turns into a tick for about 1.4 seconds after copying.
 */
export default function CodeBlock({ tabs, label = "Copy" }: { tabs: { label: string; code: string }[]; label?: string }) {
  const [at, setAt] = useState(0);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(tabs[at].code);
      setDone(true);
      setTimeout(() => setDone(false), 1400);
    } catch {
      setFailed(true);
      setTimeout(() => setFailed(false), 1400);
    }
  }
  const title = done ? "Copied" : failed ? "Copy failed" : "Copy";
  return (
    <div className="cb">
      {tabs.length > 1 && (
        <div className="cb-tabs" role="tablist" aria-label="Language">
          {tabs.map((t, i) => (
            <button key={t.label} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <pre>{tabs[at].code}</pre>
      <button type="button" className={done ? "cb-copy done" : "cb-copy"} onClick={copy} aria-label={label} title={title}>
        {/* Pixelarticons copy and check, on a 24 grid drawn at 12px so every pixel lands on a screen pixel. */}
        <svg className="cp" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M8 6h12v2H8zM4 2h12v2H4zm2 6h2v12H6zM2 4h2v12H2zm6 16h12v2H8zM20 8h2v12h-2zm-4-4h2v2h-2zM4 16h2v2H4z" />
        </svg>
        <svg className="ok" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M10 18H8v-2h2zm-2-2H6v-2h2zm4-2v2h-2v-2zm-6 0H4v-2h2zm8 0h-2v-2h2zm2-2h-2v-2h2zm2-2h-2V8h2zm2-2h-2V6h2z" />
        </svg>
      </button>
    </div>
  );
}
