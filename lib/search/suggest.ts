/**
 * Home search suggestions. A pure function from what was typed, the library and the list of known apps
 * to a ranked list of rows. No network, no state: the page passes both lists in once.
 */
import type { DifficultyLevel } from "../guide/schema";
import { popularity } from "./popular";
import { spellingsOf, typoMatches } from "./typo";

/** A guide in the library, reduced to what a suggestion row needs. */
export type LibraryEntry = {
  slug: string;
  /** Name as shown on the home cards, without a bracketed note. */
  name: string;
  /** Parent company a developer would also search by, for example "Google" for Gmail. */
  parent: string | null;
  /** Host of the provider's website without "www.", for example "notion.so". */
  host: string | null;
  level: DifficultyLevel | null;
  noOauth: boolean;
  /** No page from the provider says whether it offers OAuth. Missing means false. */
  oauthUnknown?: boolean;
  logo: string | null;
};

/** An app from Composio's list that has no guide yet. */
export type KnownEntry = { name: string; slug: string; parent: string | null };

/** typo: the name is a few letters away from what was typed, offered only when nothing matches in any other way. */
export type MatchKind = "exact" | "name_prefix" | "word_prefix" | "domain" | "parent" | "substring" | "typo";

export type Suggestion =
  | { kind: "guide"; entry: LibraryEntry; match: MatchKind; highlight: [number, number] | null }
  | { kind: "known"; entry: KnownEntry; match: MatchKind; highlight: [number, number] | null };

export type SuggestResult = {
  guides: Extract<Suggestion, { kind: "guide" }>[];
  known: Extract<Suggestion, { kind: "known" }>[];
  /** The typed text to research as is, or null when it names a library guide or a known app exactly. */
  research: string | null;
};

export const MAX_SUGGESTIONS = 8;

const RANK: Record<MatchKind, number> = { exact: 0, name_prefix: 1, word_prefix: 2, domain: 3, parent: 4, substring: 5, typo: 6 };

/** Lower case, letters and digits only: "Google  Calendar" and "google-calendar" both become "googlecalendar". */
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** If the text looks like a website, its host without "www.", else null. "https://www.notion.so/x" gives "notion.so". */
export function domainOf(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (!t || /\s/.test(t)) return null;
  const looksLikeUrl = /^https?:\/\//.test(t) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/.test(t);
  if (!looksLikeUrl) return null;
  try {
    const host = new URL(/^https?:\/\//.test(t) ? t : `https://${t}`).hostname.replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

/** The main label of a host: "figma" from "figma.com", "google" from "mail.google.com". */
function mainLabel(host: string): string {
  const parts = host.split(".");
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

/** Where the query starts a word of the name (case-insensitive), as [start, end] in the name. */
function wordStart(name: string, q: string): number {
  const lower = name.toLowerCase();
  for (let i = 0; i < lower.length; i++) {
    if ((i === 0 || /[^a-z0-9]/.test(lower[i - 1])) && lower.startsWith(q, i)) return i;
  }
  return -1;
}

type Matchable = { name: string; slug: string; parent: string | null; host?: string | null };

/** How a name matches the query, best kind first, or null. */
function matchOne(e: Matchable, q: string, domain: string | null): { match: MatchKind; highlight: [number, number] | null } | null {
  const lower = e.name.toLowerCase();
  const nq = norm(q);
  if (!nq) return null;

  if (domain) {
    const host = e.host ?? null;
    if (host && (host === domain || host.endsWith("." + domain) || domain.endsWith("." + host))) return { match: "domain", highlight: null };
    // A website typed for an app we only know by name: compare the site's main label to the name and slug.
    const label = mainLabel(domain);
    if (norm(e.name) === label || norm(e.slug) === label) return { match: "domain", highlight: null };
    return null;
  }

  if (norm(e.name) === nq || norm(e.slug) === nq) return { match: "exact", highlight: [0, e.name.length] };
  if (lower.startsWith(q)) return { match: "name_prefix", highlight: [0, q.length] };
  const w = wordStart(e.name, q);
  if (w >= 0) return { match: "word_prefix", highlight: [w, w + q.length] };
  if (e.parent && wordStart(e.parent, q) >= 0) return { match: "parent", highlight: null };
  if (q.length >= 3) {
    const i = lower.indexOf(q);
    if (i >= 0) return { match: "substring", highlight: [i, i + q.length] };
  }
  return null;
}

/** Within one match kind: popular apps first (known apps only), then shorter names, then A to Z. */
function rank<S extends { entry: { name: string; slug: string }; match: MatchKind }>(items: S[], byPopularity = false): S[] {
  const pop = (s: S) => (byPopularity ? popularity(s.entry.slug) : 0);
  return items.sort(
    (a, b) =>
      RANK[a.match] - RANK[b.match] ||
      (pop(a) === pop(b) ? 0 : pop(a) < pop(b) ? -1 : 1) ||
      a.entry.name.length - b.entry.name.length ||
      a.entry.name.localeCompare(b.entry.name),
  );
}

/**
 * Ranked suggestions. Library guides come first and are never pushed out by known apps; known apps fill the
 * rest of the cap. Known apps that already have a guide are left out.
 */
export function suggest(query: string, library: LibraryEntry[], known: KnownEntry[], max = MAX_SUGGESTIONS): SuggestResult {
  const typed = query.trim();
  if (!typed) return { guides: [], known: [], research: null };
  const q = typed.toLowerCase().replace(/\s+/g, " ");
  const domain = domainOf(typed);

  const guides = rank(
    library.flatMap((entry) => {
      const m = matchOne(entry, q, domain);
      return m ? [{ kind: "guide" as const, entry, ...m }] : [];
    }),
  ).slice(0, max);

  const inLibrary = new Set(library.flatMap((g) => [norm(g.name), norm(g.slug)]));
  const knownHits = rank(
    known.flatMap((entry) => {
      if (inLibrary.has(norm(entry.name)) || inLibrary.has(norm(entry.slug))) return [];
      const m = matchOne(entry, q, domain);
      return m ? [{ kind: "known" as const, entry, ...m }] : [];
    }),
    true,
  ).slice(0, Math.max(0, max - guides.length));

  // Nothing matched the way it was typed: offer names it may be a misspelling of, library guides first.
  if (!domain && guides.length === 0 && knownHits.length === 0) {
    guides.push(...typoMatches(typed, library).slice(0, max).map(({ entry }) => ({ kind: "guide" as const, entry, match: "typo" as const, highlight: null })));
    // "Granola MCP" on Composio's list is the same app as a Granola guide: offer the guide only.
    const libSpellings = new Set(library.flatMap(spellingsOf));
    const fromKnown = typoMatches(typed, known.filter((k) => !spellingsOf(k).some((n) => libSpellings.has(n))));
    knownHits.push(...fromKnown.slice(0, Math.max(0, max - guides.length)).map(({ entry }) => ({ kind: "known" as const, entry, match: "typo" as const, highlight: null })));
  }

  const nq = norm(typed);
  const exactGuide = library.some((g) => norm(g.name) === nq || norm(g.slug) === nq);
  const exactKnown = knownHits.some((k) => k.match === "exact");
  return { guides, known: knownHits, research: exactGuide || exactKnown || !nq ? null : typed };
}
