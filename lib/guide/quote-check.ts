/**
 * Checks whether a quote appears in the raw text of a page.
 * Pure functions, no network. Matching ignores case, whitespace runs, quote styles, dash styles
 * and zero-width characters. A quote may contain "..." to skip text: each part must appear in order.
 */

const SINGLE_QUOTES = /[‘’‚‛′`´]/;
const DOUBLE_QUOTES = /[“”„‟″«»]/;
const DASHES = /[‐-―−]/;
const INVISIBLE = /[​-‍﻿­]/;
const CLOSING = new Set([".", ",", ";", ":", "!", "?", ")", "]"]);
const OPENING = new Set(["(", "["]);

/**
 * Normalise text for matching, keeping for every output character the index of the input
 * character it came from, so an excerpt can be cut from the original text.
 */
function normalizeWithMap(s: string): { text: string; map: number[] } {
  const out: string[] = [];
  const map: number[] = [];
  const push = (c: string, i: number) => {
    out.push(c);
    map.push(i);
  };
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (INVISIBLE.test(c)) continue;
    if (SINGLE_QUOTES.test(c)) c = "'";
    else if (DOUBLE_QUOTES.test(c)) c = '"';
    else if (DASHES.test(c)) c = "-";
    else if (c === "…") c = "...";
    else if (/\s/.test(c)) c = " ";
    else c = c.normalize("NFKC").toLowerCase();
    // A list marker (a dash or bullet standing alone before a space) is layout, not words: a quote copied without it
    // still matches (13 December 2026).
    if ((c === "-" || c === "•" || c === "*" || c === "·") && (out.length === 0 || out[out.length - 1] === " ") && (i + 1 >= s.length || /\s/.test(s[i + 1]))) continue;

    for (const ch of c) {
      const last = out[out.length - 1];
      if (ch === " ") {
        // Collapse runs, drop leading space, drop space after an opening bracket.
        if (out.length === 0 || last === " " || OPENING.has(last)) continue;
        push(ch, i);
      } else {
        // Drop a space before closing punctuation ("word ." becomes "word.").
        if (CLOSING.has(ch) && last === " ") {
          out.pop();
          map.pop();
        }
        push(ch, i);
      }
    }
  }
  if (out[out.length - 1] === " ") {
    out.pop();
    map.pop();
  }
  return { text: out.join(""), map };
}

export function normalizeForMatch(s: string): string {
  return normalizeWithMap(s).text;
}

export type QuoteMatch = {
  found: boolean;
  /** Original page text around the quote (about `context` characters each side), when found. */
  excerpt: string | null;
};

/** Minimum length of a quote, and of each part when the quote uses "...". */
const MIN_PART = 12;
/**
 * Most characters of page text between two parts of a quote. The proof of one fact can stand in several places (a
 * table heading and a row under it, a post's date and its sentence), but close together: the second check reads
 * everything from the first part to the last.
 */
export const MAX_GAP = 3000;

export function findQuote(pageText: string, quote: string, context = 200): QuoteMatch {
  const { text: page, map } = normalizeWithMap(pageText);
  const parts = normalizeForMatch(quote)
    .replace(/^["']+|["']+$/g, "")
    .split(/\s*\.\.\.\s*/)
    // A sentence's full stop just before " ... " is left at the start of the next part: it belongs to neither.
    .map((p) => p.replace(/^[.\s]+/, "").trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0 || parts.some((p) => p.length < MIN_PART)) return { found: false, excerpt: null };

  // The first part may stand in several places on the page: try each, and keep the first where the rest follows close by.
  let firstAt = -1;
  let from = -1;
  for (let at = page.indexOf(parts[0]); at >= 0 && from < 0; at = page.indexOf(parts[0], at + 1)) {
    let end = at + parts[0].length;
    for (const part of parts.slice(1)) {
      const i = page.indexOf(part, end);
      if (i < 0 || i - end > MAX_GAP) {
        end = -1;
        break;
      }
      end = i + part.length;
    }
    if (end >= 0) {
      firstAt = at;
      from = end;
    }
  }
  if (from < 0) return { found: false, excerpt: null };
  const origStart = map[firstAt];
  const origEnd = map[from - 1] + 1;
  const start = Math.max(0, origStart - context);
  const end = Math.min(pageText.length, origEnd + context);
  const excerpt =
    (start > 0 ? "..." : "") + pageText.slice(start, end).replace(/\s+/g, " ").trim() + (end < pageText.length ? "..." : "");
  return { found: true, excerpt };
}
