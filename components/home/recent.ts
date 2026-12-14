/** Guides this browser opened, most recent first, kept in localStorage. No account and nothing sent to the server. */
const KEY = "recently-viewed-guides";
const MAX = 8;
export const RECENT_EVENT = "recently-viewed-change";

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function addRecent(slug: string): void {
  try {
    const next = [slug, ...readRecent().filter((s) => s !== slug)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(RECENT_EVENT));
  } catch {
    // Storage blocked: nothing to remember.
  }
}
