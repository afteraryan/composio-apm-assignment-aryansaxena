import { Fragment, type ReactNode } from "react";
import { REF_MARK } from "@/lib/guide/references";
import CopyCode from "./CopyCode";
import { Ref } from "./Refs";

/**
 * Plain text with URLs and code-like tokens shown in code format.
 * Code-like: URLs, and lowercase identifiers joined by dots, underscores or an equals sign,
 * such as files.content.read, client_id or token_access_type=offline.
 */
const TOKEN = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])|(\b[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*(?:[._][a-z0-9*]+)(?:=[A-Za-z0-9_.*-]+)?\b\*?)/g;

function looksLikeCode(t: string): boolean {
  if (t.startsWith("http")) return true;
  if (t.includes("_") || t.includes("=")) return true;
  // Dotted names: every part at least two characters, so "e.g" and "i.e" stay text.
  const parts = t.replace(/\*$/, "").split(".");
  return parts.length > 1 && parts.every((p) => p.length >= 2 || p === "*");
}

/** copyable: values get a Copy button (use in steps, where the developer pastes them into a form). */
export default function RichText({ text, copyable = false }: { text: string; copyable?: boolean }) {
  // Split at the proof numbers first, so a number right after a web address is not read as part of it.
  return <>{text.split(REF_MARK).map((t, i) => (i % 2 ? <Ref key={i} n={Number(t)} /> : <Bold key={i} text={t} copyable={copyable} />))}</>;
}

/** Agents write the names of buttons and screens as **Allow** here too, as they do in the steps. */
function Bold({ text, copyable }: { text: string; copyable: boolean }) {
  return <>{text.split(/\*\*([^*\n]+)\*\*/).map((t, i) => (i % 2 ? <strong key={i}>{t}</strong> : <Plain key={i} text={t} copyable={copyable} />))}</>;
}

function Plain({ text, copyable }: { text: string; copyable: boolean }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0];
    const at = m.index ?? 0;
    if (!looksLikeCode(t)) continue;
    if (at > last) out.push(text.slice(last, at));
    out.push(copyable ? <CopyCode key={at} text={t} /> : <code key={at}>{t}</code>);
    last = at + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out.map((n, i) => (typeof n === "string" ? <Fragment key={`t${i}`}>{n}</Fragment> : n))}</>;
}
