"use client";
import { useState } from "react";

type Props = { label: string; text?: string; fetchUrl?: string; copyPageLink?: boolean; primary?: boolean };

export default function CopyButton({ label, text, fetchUrl, copyPageLink, primary }: Props) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function onClick() {
    try {
      let value = text ?? "";
      if (copyPageLink) value = window.location.href;
      if (fetchUrl) value = await (await fetch(fetchUrl)).text();
      await navigator.clipboard.writeText(value);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <button type="button" className={primary ? "btn" : "btn btn-small"} onClick={onClick}>
      {state === "done" ? "Copied" : state === "failed" ? "Copy failed" : label}
    </button>
  );
}
