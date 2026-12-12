"use client";
import { useState } from "react";

/** A value shown in code format with a small Copy button beside it, for values a developer pastes into a form. */
export default function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      /* clipboard refused: nothing to do */
    }
  }
  return (
    <span className="copy-code">
      <code>{text}</code>
      <button type="button" className="copy-code-btn" onClick={copy} aria-label={`Copy ${text}`}>
        {done ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
