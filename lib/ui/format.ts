import type { Guide, StepOwner, TimeRange } from "@/lib/guide/schema";

export function rangeText(r: TimeRange): string {
  if ((r.min === null && r.max === null) || (r.min === 0 && r.max === null)) return "Unknown";
  if (r.min !== null && r.max !== null) {
    if (r.min === 0 && r.max === 0) return "No wait (0 " + r.unit + ")";
    return r.min === r.max ? `${r.min} ${r.unit}` : `${r.min} to ${r.max} ${r.unit}`;
  }
  return r.min !== null ? `At least ${r.min} ${r.unit}` : `Up to ${r.max} ${r.unit}`;
}

const MINUTES: Record<TimeRange["unit"], number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
const UNITS: TimeRange["unit"][] = ["minutes", "hours", "days", "weeks"];

const hasValue = (r: TimeRange) => !((r.min === null && r.max === null) || (r.min === 0 && r.max === null));

/**
 * Hands-on time until outside users can connect. Launch includes the earlier work, so this is the
 * own-account time plus the extra launch work, and is never less than the own-account time.
 * If either side is unknown, the outside figure is returned unchanged.
 */
export function cumulativeRange(own: TimeRange, extra: TimeRange): TimeRange {
  if (!hasValue(own) || !hasValue(extra)) return extra;
  const unit = UNITS[Math.max(UNITS.indexOf(own.unit), UNITS.indexOf(extra.unit))];
  const conv = (v: number | null, u: TimeRange["unit"]) => (v === null ? null : (v * MINUTES[u]) / MINUTES[unit]);
  const round = (v: number) => Math.round(v * 10) / 10;
  const min = round((conv(own.min, own.unit) ?? 0) + (conv(extra.min, extra.unit) ?? 0));
  const a = conv(own.max, own.unit);
  const b = conv(extra.max, extra.unit);
  return { min, max: a !== null && b !== null ? round(a + b) : null, unit };
}

/** A yes or no that nobody confirmed is shown as "Probably yes (not confirmed)". Display only. */
export function displayAnswer(answer: string, label: string | null | undefined): string {
  if ((answer === "yes" || answer === "no") && (!label || label === "unverified")) {
    return `Probably ${answer} (not confirmed)`;
  }
  return answer;
}

export const CUMULATIVE_NOTE = "including the setup above";

export const dateText =(iso: string) => iso.slice(0, 10);

export const OWNER_LABEL: Record<StepOwner, string> = {
  agent: "Agent can do this",
  agent_drafts: "Agent drafts, you submit",
  you: "You",
  provider: "Provider wait",
  customer_admin: "Customer's admin",
};

export const REASON_TEXT: Record<string, string> = {
  quote_found: "The quote was found in the text of the cited page.",
  quote_not_found: "The page was readable, but the quote was not found in it. The wording may be a paraphrase.",
  page_not_checkable: "The cited page returned no readable text, so the quote could not be checked.",
  no_quote: "A source was given without a quote, so nothing could be checked.",
  no_source: "No source. This is the agent's own inference or memory.",
  endpoint_response: "Our code requested this address and recorded the response.",
};

export const STAGE_TITLE: Record<string, string> = {
  build: "Build: your own account",
  beta: "Beta: limited outside users",
  launch: "Launch: the public",
};

export function logoSlug(name: string, slug: string): string {
  return slug || name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Host of a URL without "www.", or null if it is not a valid URL. */
function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Registrable domain, approximated: the last two labels, or three for names like example.co.uk. */
function baseDomain(host: string): string {
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const second = parts[parts.length - 2];
  const threeLabels = parts[parts.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(second);
  return parts.slice(threeLabels ? -3 : -2).join(".");
}

/** The provider's own domains, taken from its website, docs and console URLs. */
export function providerDomains(p: { website: string | null; developerDocsUrl: string | null; developerConsoleUrl: string | null }): string[] {
  const out = new Set<string>();
  for (const u of [p.website, p.developerDocsUrl, p.developerConsoleUrl]) {
    const h = hostOf(u);
    if (h) out.add(baseDomain(h));
  }
  return [...out];
}

/** Is the source URL on one of the provider's own domains, or on a third-party site? */
export function sourceOrigin(sourceUrl: string | null, domains: string[]): { kind: "provider" | "third_party"; host: string } | null {
  const host = hostOf(sourceUrl);
  if (!host) return null;
  return { kind: domains.includes(baseDomain(host)) ? "provider" : "third_party", host };
}

/** The provider logo saved by the pipeline, with a version so a new logo is not served from cache. */
export const logoSrc = (g: Pick<Guide, "slug" | "logo">) => (g.logo ? `/api/logos/${g.slug}?v=${encodeURIComponent(g.logo.file + g.logo.sourceUrl.length)}` : null);
