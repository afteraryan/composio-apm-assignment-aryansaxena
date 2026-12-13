/**
 * Free typo matching: is the typed text a misspelling of a name we already know (a library guide or an app on
 * Composio's list)? Used by the home search suggestions, by the server before triage, and to give triage the
 * close names it should consider. Pure functions, no network.
 */

/** Lower case, letters and digits only, in any alphabet: "Google  Calendar" and "google-calendar" both become "googlecalendar". */
export const squash = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Edit distance where swapping two neighbouring letters counts as one edit ("notoin" is one edit from "notion").
 * Stops early and returns limit + 1 once the distance must exceed limit.
 */
export function editDistance(a: string, b: string, limit = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const prev2 = new Array<number>(b.length + 1).fill(0);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > limit) return limit + 1;
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
}

/**
 * How many edits a name of this length may be away and still count as a typo. Names of three letters or fewer allow
 * none: almost every short name is one letter from another product.
 */
export function allowedEdits(length: number): number {
  if (length < 4) return 0;
  if (length < 9) return 1;
  return 2;
}

export type Named = { name: string; slug: string };

/**
 * The spellings an entry is matched by: its name and slug, and both without a trailing "MCP". Almost half of
 * Composio's list is named that way ("Granola MCP"), and nobody types the suffix.
 */
export function spellingsOf(e: Named): string[] {
  const base = (v: string) => v.replace(/[\s_-]*mcp$/i, "");
  return [...new Set([e.name, e.slug, base(e.name), base(e.slug)].map(squash).filter(Boolean))];
}

/**
 * The entries whose name or slug is a typo away from the text, closest first. An entry that matches exactly is
 * not a typo and makes the result empty: the text then names that entry.
 */
export function typoMatches<T extends Named>(text: string, entries: readonly T[], extra = 0): { entry: T; edits: number }[] {
  const q = squash(text);
  const allowed = allowedEdits(q.length) + extra;
  if (!q || allowed === 0) return [];
  const out: { entry: T; edits: number }[] = [];
  for (const entry of entries) {
    const names = spellingsOf(entry);
    if (names.includes(q)) return [];
    const edits = Math.min(...names.map((n) => editDistance(q, n, allowed)));
    if (edits <= allowed) out.push({ entry, edits });
  }
  return out.sort((a, b) => a.edits - b.edits || a.entry.name.length - b.entry.name.length || a.entry.name.localeCompare(b.entry.name));
}

/** True when b is a with two neighbouring letters swapped ("notoin" and "notion"). */
export function isSwap(a: string, b: string): boolean {
  const x = squash(a);
  const y = squash(b);
  if (x.length !== y.length) return false;
  const diff = [...x].flatMap((c, i) => (c === y[i] ? [] : [i]));
  return diff.length === 2 && diff[1] === diff[0] + 1 && x[diff[0]] === y[diff[1]] && x[diff[1]] === y[diff[0]];
}

/**
 * A typo sure enough to stop the visitor without asking a model: a name of seven letters or more, or two
 * neighbouring letters swapped. Shorter names one letter apart are often different products (Motion and Notion,
 * Loom and Zoom), so those go to triage, which searches the web.
 */
export function isSureTypo(typed: string, name: string): boolean {
  return squash(typed).length >= 7 || isSwap(typed, name);
}
