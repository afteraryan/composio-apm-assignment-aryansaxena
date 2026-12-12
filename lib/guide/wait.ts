/**
 * The wait shown as a headline on the home page, built by code from typed wait parts.
 *
 * A time estimate holds a list of wait parts. The headline for a stage is built only from parts of kind review
 * that gate that stage: provider docs first, else a provider staff post (with its year), else developer reports
 * (with how many and their date range), else Unknown. Billing cycles, activation delays and beta approvals are
 * never the review wait: they come back as their own plain lines. A tier with no review wait shows "No review wait".
 * Guides saved before wait parts existed fall back to their two older fields.
 */
import type { Claim, Difficulty, GuideTimeEstimate, TimeRange, WaitGate, WaitPart } from "./schema";
import { rangeText } from "../ui/format";

export type HeadlineWait = {
  text: string;
  source: "provider docs" | "provider staff post" | "developers report" | "provider states" | "no review" | "unknown";
  /** Set when the supporting source shows a year before the current one (older figures). */
  year?: number;
  /** Developer reports only: how many reports and the dates they span. */
  reports?: { count: number; from: string | null; to: string | null };
  /** Short name of the review the figure belongs to, taken from the part's claim text. */
  name?: string;
  /** When developers also report a wait for the same review, shown beside the provider's figure. */
  devReports?: { text: string; count: number; from: string | null; to: string | null };
};

/** True if the range holds a real figure. A lone 0 minimum with no maximum says nothing. */
export function hasFigure(r: TimeRange | null | undefined): r is TimeRange {
  if (!r) return false;
  if (r.min === null && r.max === null) return false;
  if (r.min === 0 && r.max === null) return false;
  return true;
}

const isZero = (r: TimeRange) => r.min === 0 && r.max === 0;
const figureText = (r: TimeRange) => (isZero(r) ? "No review wait" : rangeText(r));
const MIN_PER: Record<TimeRange["unit"], number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };

/** The year of a part's source date, or null. */
function partYear(p: Pick<WaitPart, "sourceDate">): number | null {
  const m = (p.sourceDate ?? "").match(/(?<![0-9])(19|20)[0-9]{2}(?![0-9])/);
  return m ? Number(m[0]) : null;
}

/** One range covering all the given ranges, in the unit of the first. Null if none has a figure. */
export function envelope(ranges: TimeRange[]): TimeRange | null {
  const rs = ranges.filter(hasFigure);
  if (rs.length === 0) return null;
  const unit = rs[0].unit;
  const conv = (v: number, u: TimeRange["unit"]) => Math.round(((v * MIN_PER[u]) / MIN_PER[unit]) * 10) / 10;
  const mins = rs.map((r) => (r.min ?? r.max!)).map((v, i) => conv(v, rs[i].unit));
  const maxes = rs.map((r) => r.max).map((v, i) => (v === null ? null : conv(v, rs[i].unit)));
  return { min: Math.min(...mins), max: maxes.some((m) => m === null) ? null : Math.max(...(maxes as number[])), unit };
}

const GATE_LABEL: Record<WaitGate, string> = { own_account: "your own account", beta: "the beta stage", public_launch: "public launch" };

const spanMin = (r: TimeRange) => ((r.max ?? r.min ?? 0) * MIN_PER[r.unit]);

/** Short name of a review: the first sentence of its claim text, cut to 70 characters. */
function partName(p: WaitPart): string {
  const t = (p.claim?.text ?? "").replace(/\s+/g, " ").trim();
  const first = t.split(/(?<=[.!?])\s/)[0] ?? t;
  return first.length > 70 ? first.slice(0, 67).trimEnd() + "..." : first;
}

/** The provider review part that sets the headline: docs before staff posts, and the longest one on its own range. */
function chosenProviderPart(parts: WaitPart[], gate: WaitGate, tier: Difficulty["rating"] | undefined): WaitPart | null {
  const reviewTier = gate === "public_launch" && (tier === "Review required" || tier === "Gated");
  const ok = parts.filter((p) => p.kind === "review" && p.gates === gate && hasFigure(p.range) && !(reviewTier && isZero(p.range!)));
  for (const by of ["provider_docs", "provider_staff_post"] as const) {
    const group = ok.filter((p) => p.statedBy === by);
    if (group.length) return group.reduce((best, p) => (spanMin(p.range!) > spanMin(best.range!) ? p : best));
  }
  return null;
}

/** Headline for what the given stage waits on, from review parts only. Different reviews are never merged into one range. */
export function headlineFromParts(parts: WaitPart[], gate: WaitGate, tier: Difficulty["rating"] | undefined): HeadlineWait {
  const reviewTier = gate === "public_launch" && (tier === "Review required" || tier === "Gated");
  const review = parts.filter((p) => p.kind === "review" && p.gates === gate && !(reviewTier && p.range && isZero(p.range)));
  const devs = review.filter((p) => p.statedBy === "developer_report" && hasFigure(p.range));
  const dates = devs.map((p) => p.sourceDate).filter((d): d is string => !!d).sort();
  const devInfo = devs.length
    ? { text: figureText(envelope(devs.map((p) => p.range!))!), count: devs.length, from: dates[0] ?? null, to: dates[dates.length - 1] ?? null }
    : null;
  const multi = review.filter((p) => p.statedBy !== "developer_report" && hasFigure(p.range)).length > 1;
  const main = chosenProviderPart(parts, gate, tier);
  if (main) {
    const y = partYear(main);
    const source = main.statedBy === "provider_docs" ? "provider docs" : "provider staff post";
    return {
      text: figureText(main.range!),
      source,
      ...(y !== null && (main.statedBy === "provider_staff_post" || y < new Date().getFullYear()) ? { year: y } : {}),
      ...(multi ? { name: partName(main) } : {}),
      ...(devInfo ? { devReports: devInfo } : {}),
    };
  }
  if (devInfo) return { text: devInfo.text, source: "developers report", reports: { count: devInfo.count, from: devInfo.from, to: devInfo.to } };
  if (review.length === 0 && (tier === "Self-serve" || gate === "own_account")) return { text: "No review wait", source: "no review" };
  return { text: "Unknown", source: "unknown" };
}

/** Plain lines for waits that are not the review wait: billing cycles, activation delays, beta waits, others. */
export function otherWaitLines(parts: WaitPart[], gate: WaitGate, tier?: Difficulty["rating"]): string[] {
  const out: string[] = [];
  const main = chosenProviderPart(parts, gate, tier);
  for (const p of parts) {
    if (p.kind === "review" && p.gates === gate && p.statedBy !== "developer_report" && hasFigure(p.range) && p !== main && main) {
      out.push(`Other review: ${rangeText(p.range)} (${statedByText(p)}): ${partName(p)}`);
      continue;
    }
    if (!hasFigure(p.range)) continue;
    let label: string | null = null;
    if (p.kind === "billing_cycle" && p.gates === gate) label = "Billing cycle delay";
    else if (p.kind === "activation_delay" && p.gates === gate) label = "Delay after creating the app";
    else if (p.kind === "other" && p.gates === gate) label = "Other wait";
    else if ((p.kind === "beta_approval" || (p.kind === "review" && p.gates === "beta")) && gate === "public_launch") label = "Beta approval wait";
    if (label) out.push(`${label}: ${rangeText(p.range)} (${statedByText(p)})`);
  }
  return out;
}

function statedByText(p: WaitPart): string {
  const y = partYear(p);
  const by = p.statedBy === "provider_docs" ? "provider docs" : p.statedBy === "provider_staff_post" ? "provider staff post" : "one developer report";
  return y ? `${by}, ${p.sourceDate && p.sourceDate.length > 4 ? p.sourceDate : y}` : by;
}

const GATE_OF = { own: "own_account", outside: "public_launch" } as const;

/** Headline for one of the two stages. Falls back to the older two fields when the guide has no wait parts. */
export function headlineWait(t: GuideTimeEstimate, tier: Difficulty["rating"], audience: "own" | "outside" = "outside"): HeadlineWait {
  if (t.waitParts && t.waitParts.length > 0) return headlineFromParts(t.waitParts, GATE_OF[audience], tier);
  return legacyHeadline(t, tier, audience);
}

/** Extra plain lines under the headline (billing cycle, activation delay, beta approval). */
export function extraWaitLines(t: GuideTimeEstimate, audience: "own" | "outside" = "outside", tier?: Difficulty["rating"]): string[] {
  return t.waitParts ? otherWaitLines(t.waitParts, GATE_OF[audience], tier) : [];
}

function legacyHeadline(t: GuideTimeEstimate, tier: Difficulty["rating"], audience: "own" | "outside"): HeadlineWait {
  const reviewTier = audience === "outside" && (tier === "Review required" || tier === "Gated");
  const candidates: Array<[TimeRange | undefined, HeadlineWait["source"], Claim | undefined]> = [
    [t.providerStatedWait?.range, "provider states", t.providerStatedWait?.claim],
    [t.developerReportedWait?.range, "developers report", t.developerReportedWait?.claim],
  ];
  for (const [range, source, claim] of candidates) {
    if (!hasFigure(range)) continue;
    if (reviewTier && isZero(range)) continue;
    // No year is guessed from numbers in the claim (Aryan, 12 December 2026): only a wait part's proven date carries one.
    return { text: rangeText(range), source };
  }
  return { text: "Unknown", source: "unknown" };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 2026" from 2026-11-19, "2026" from a bare year. */
function monthYear(d: string): string {
  const m = d.match(/^((?:19|20)\d{2})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : d;
}
function spanText(count: number, from: string | null, to: string | null): string {
  const a = from ? monthYear(from) : null;
  const b = to ? monthYear(to) : null;
  const span = a && b ? (a === b ? `, ${a}` : `, ${a} to ${b}`) : "";
  return `${count} ${count === 1 ? "report" : "reports"}${span}`;
}

/** "3 to 4 days (provider docs)" or "Unknown". Developer reports are named as reports, never as typical. */
export function waitLabel(w: HeadlineWait): string {
  if (w.source === "unknown" || w.source === "no review") return w.text;
  if (w.source === "developers report" && w.reports) return `${w.text} (developers report, ${spanText(w.reports.count, w.reports.from, w.reports.to)})`;
  const base =
    w.source === "provider staff post"
      ? `${w.text} (provider staff post${w.year ? `, ${w.year}` : ""}${w.name ? `, ${w.name}` : ""})`
      : `${w.text} (${w.source}${w.name ? `, ${w.name}` : ""})${w.year ? ` (figure from ${w.year})` : ""}`;
  return w.devReports ? `${base}; developers report ${w.devReports.text} (${spanText(w.devReports.count, w.devReports.from, w.devReports.to)})` : base;
}

/**
 * A wait part's date, kept only as far as its claim's quotes show it: the whole date when the quotes show its day,
 * month and year (as 2026-10-26 or in words, "October 26, 2026" or "26 Oct 2026"), else its year, else null.
 */
export function provenDate(date: string | null, quotes: (string | null | undefined)[]): string | null {
  if (!date) return null;
  const q = quotes.filter(Boolean).join(" ").toLowerCase();
  const m = date.match(/^((?:19|20)\d{2})(?:-(\d{2})-(\d{2}))?/);
  if (!m) return null;
  const [, year, month, day] = m;
  if (!new RegExp(`(?<!\\d)${year}(?!\\d)`).test(q)) return null;
  if (!month || q.includes(date.slice(0, 10))) return month ? date : year;
  const name = MONTHS[Number(month) - 1]?.toLowerCase();
  const d = String(Number(day));
  const words = !!name && new RegExp(`\\b${name}[a-z]*\\.? ${d}(?!\\d)|(?<!\\d)${d} ${name}[a-z]*\\b`).test(q);
  return words ? date : year;
}
