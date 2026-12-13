/** Builds the compact lists the home search needs, on the server, from saved guides and data/known-apps.json. */
import type { Guide } from "../guide/schema";
import knownApps from "../../data/known-apps.json";
import { displayName } from "./names";
import { parentOf } from "./parents";
import type { LibraryEntry } from "./suggest";

/** The name without a bracketed note, as on the home cards: "Trello" from "Trello (Atlassian)". */
const shortName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "") || name;

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function libraryEntry(g: Guide, logo: string | null): LibraryEntry {
  const name = shortName(g.provider.name);
  return {
    slug: g.slug,
    name,
    parent: parentOf(name),
    host: hostOf(g.provider.website),
    level: g.overallDifficulty?.level ?? null,
    noOauth: g.status === "no_oauth",
    oauthUnknown: g.status === "oauth_unknown",
    logo,
  };
}

/** Known apps as name and slug pairs, the smallest form to send to the browser. Odd source spellings are corrected here. */
export const knownPairs: [string, string][] = knownApps.apps.map((a) => [displayName(a.name, a.slug), a.slug]);
