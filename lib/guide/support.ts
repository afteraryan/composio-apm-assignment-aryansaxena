/**
 * Pure helpers for the correction step: pick out a claim's distinctive tokens, find passages on a page that
 * contain tokens the current quote lacks, check that a split lost nothing, and decide what to do with a typed slot.
 * No network, no model.
 */
import { normalizeForMatch } from "./quote-check";

const STOP_CAPS = new Set(["the", "a", "an", "in", "on", "at", "to", "for", "and", "or", "if", "it", "this", "that", "you", "your", "we", "no", "yes", "not", "only", "all"]);

/**
 * Tokens that carry the specific content of a claim: numbers, scope or endpoint names (letters with . : / _ inside),
 * ALL CAPS words and proper nouns (capitalised words that do not start a sentence). `ignore` lists words to skip,
 * for example the provider's own name, which every passage mentions.
 */
export function extractTokens(text: string, ignore: string[] = [], properNouns = true): string[] {
  const skip = new Set(ignore.map((s) => s.toLowerCase()));
  const out = new Map<string, string>();
  const add = (t: string) => {
    const k = t.replace(/[.,;:]+$/, "").toLowerCase();
    if (k && !skip.has(k) && !out.has(k)) out.set(k, k);
  };
  // A number keeps a short unit written onto it ("100k", "5m", "2bn"), so it is only found where the same unit is.
  for (const m of text.matchAll(/(?<![A-Za-z0-9])\d[\d,]*(?:\.\d+)?(?:(?:k|m|bn)(?![a-z]))?/gi)) add(m[0].replace(/,/g, ""));
  for (const m of text.matchAll(/[A-Za-z][\w-]*(?:[./:_][\w-]+)+/g)) add(m[0]);
  for (const m of text.matchAll(/\b[A-Z]{2,}\b/g)) add(m[0]);
  if (!properNouns) return [...out.keys()];
  const words = [...text.matchAll(/[A-Za-z][A-Za-z'-]*/g)];
  for (const m of words) {
    const w = m[0];
    const before = text.slice(0, m.index).trimEnd();
    const startsSentence = before === "" || /[.!?:]$/.test(before);
    if (/^[A-Z][a-z]/.test(w) && !startsSentence && !STOP_CAPS.has(w.toLowerCase())) add(w);
  }
  return [...out.keys()];
}

/**
 * Does the text contain the token? Numbers match as whole numbers, words as whole words (case ignored). A word may
 * be followed by a plural ending ("API" is in "APIs", "FAQ" in "FAQs"): the whole-word match refused facts that stood
 * word for word in their quote (13 December 2026).
 */
export function textHasToken(text: string, token: string): boolean {
  const t = normalizeForMatch(text).replace(/(\d),(\d)/g, "$1$2");
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, (m) => "\\" + m);
  const plural = /[a-z]$/i.test(token) && !/\d/.test(token) ? "(?:e?s)?" : "";
  return new RegExp(`(^|[^a-z0-9])${esc}${plural}($|[^a-z0-9])`).test(t);
}

/**
 * The claim's numbers (dates and years among them), names with . / : _ inside (scopes, endpoints, addresses) and ALL
 * CAPS words that its quote does not contain. Capitalised words are left out: a claim may name its subject in other
 * words than the quote ("Google" for "we"), so only these tokens can be checked by code.
 */
export function unquotedTokens(claimText: string, quote: string, context = ""): string[] {
  // A number must stand in the quote itself. A name or capitalised term may instead stand in the context (the page's
  // title and address, and the text just around the quote: the subject of a passage is often named there), or be the
  // initials of words the quote spells out ("DCR" for "Dynamic Client Registration"). 13 December 2026: these refused
  // facts the quote proves.
  return extractTokens(claimText, [], false).filter(
    (t) => !textHasToken(quote, t) && (/^\d/.test(t) || !(textHasToken(context, t) || isInitialsOf(quote, t))),
  );
}

/** True when the token's letters are the first letters of consecutive words of the text (hyphens split words). */
export function isInitialsOf(text: string, token: string): boolean {
  const letters = token.toLowerCase();
  if (!/^[a-z]{2,6}$/.test(letters)) return false;
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i + letters.length <= words.length; i++) {
    if ([...letters].every((ch, j) => words[i + j][0] === ch)) return true;
  }
  return false;
}

/** Tokens of the claim that its current quote does not contain. */
export function missingTokens(claimText: string, quote: string | null, ignore: string[] = []): string[] {
  return extractTokens(claimText, ignore).filter((t) => !quote || !textHasToken(quote, t));
}

export type Candidate = { passage: string; matched: string[] };

/**
 * Passages of a page (a sentence with its neighbours) that contain the claim's missing tokens.
 * With one or two tokens all must be present; with more, at least 60 percent. Best first, overlaps removed.
 */
export function findCandidates(pageText: string, tokens: string[], max = 3, maxChars = 700): Candidate[] {
  if (tokens.length === 0) return [];
  const need = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6);
  const sentences = pageText.split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  const scored: { i: number; passage: string; matched: string[] }[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const passage = sentences.slice(Math.max(0, i - 1), i + 2).join(" ").slice(0, maxChars);
    const matched = tokens.filter((t) => textHasToken(passage, t));
    if (matched.length >= need) scored.push({ i, passage, matched });
  }
  scored.sort((a, b) => b.matched.length - a.matched.length || a.i - b.i);
  const picked: typeof scored = [];
  for (const s of scored) if (picked.every((p) => Math.abs(p.i - s.i) > 2)) picked.push(s);
  return picked.slice(0, max).map(({ passage, matched }) => ({ passage, matched }));
}

/** A split is lossless when every distinctive token of the original is in the kept part or in a removed detail. */
export function splitIsLossless(original: string, kept: string, removed: string[]): boolean {
  const joined = [kept, ...removed].join(" ");
  return extractTokens(original).every((t) => textHasToken(joined, t));
}

export type SlotDecision = "keep" | "mark_unverified" | "set_unknown";

/**
 * What to do with a claim in a typed slot whose quote did not support it.
 * - The quote is about the slot's subject: keep working on the claim (split off what is unsupported).
 * - It is not, and the claim's own text states something about the subject: mark the claim unverified.
 * - It is not, and the claim's text says nothing about the subject: the slot becomes unknown.
 */
export function slotDecision(j: { aboutSubject: boolean; originalMakesStatement: boolean }): SlotDecision {
  if (j.aboutSubject) return "keep";
  return j.originalMakesStatement ? "mark_unverified" : "set_unknown";
}
