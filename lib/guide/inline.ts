/**
 * The small inline markup used in a step's clicks, why and finishedWhen texts.
 *
 *   **Create App**             an exact button, menu, tab or field name: shown in bold
 *   `chat:write`               an example (an example scope name, an example ID): a small grey label, never copied
 *   [api.slack.com/apps](https://api.slack.com/apps)   a page to visit: a real link that opens in a new tab
 *   https://api.slack.com/apps a bare web address is also a link to visit, shown without "https://"
 *
 * Values the developer must paste somewhere never go inline: they go in the click's `paste` field,
 * which the page shows as a code block with a copy icon.
 * The markup is valid Markdown, so the Markdown export keeps the text as it is.
 */

import { REF_MARK } from "./references";

export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "example"; text: string }
  | { kind: "link"; text: string; url: string }
  /** A mark [[3]] that points to proof number 3 (lib/guide/references.ts). Its text is empty. */
  | { kind: "ref"; text: ""; n: number };

// Order matters: a markdown link first, then bold, then an example, then a bare URL.
const TOKEN = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+?)\*\*|`([^`\n]+)`|(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])/g;

/** The text of a bare web address as shown on the page: without the scheme, "www." and a trailing slash. */
export function linkText(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
}

/** Split one line of step text into plain text, bold names, example labels, links and proof numbers. */
export function parseInline(text: string): InlinePart[] {
  // Split at the marks first, so a mark right after a web address is not read as part of it.
  return text.split(REF_MARK).flatMap((t, i): InlinePart[] => (i % 2 ? [{ kind: "ref", text: "", n: Number(t) }] : parseMarkup(t)));
}

function parseMarkup(text: string): InlinePart[] {
  const out: InlinePart[] = [];
  let last = 0;
  const push = (p: InlinePart) => {
    const prev = out[out.length - 1];
    if (p.kind === "text" && prev?.kind === "text") prev.text += p.text;
    else out.push(p);
  };
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) push({ kind: "text", text: text.slice(last, at) });
    if (m[1] !== undefined) push({ kind: "link", text: m[1], url: m[2] });
    else if (m[3] !== undefined) push({ kind: "bold", text: m[3] });
    else if (m[4] !== undefined) push({ kind: "example", text: m[4] });
    else push({ kind: "link", text: linkText(m[5]), url: m[5] });
    last = at + m[0].length;
  }
  if (last < text.length) push({ kind: "text", text: text.slice(last) });
  return out;
}
