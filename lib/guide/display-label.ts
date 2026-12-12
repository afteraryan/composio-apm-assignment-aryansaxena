/**
 * The label a reader sees. The stored evidence label stays as it is (quote_confirmed means "our code found the
 * quote on the page"). What is shown also depends on the second check, so the label says what was proved.
 * This is the only place that turns a stored label and a verdict into a displayed label.
 */
import type { Claim } from "./schema";

export const DISPLAY_LABELS = [
  "quote_supports",
  "quote_goes_further",
  "quote_not_checked",
  "endpoint_checked",
  "source_cited",
  "unverified",
] as const;
export type DisplayLabel = (typeof DISPLAY_LABELS)[number];

export const DISPLAY_TEXT: Record<DisplayLabel, string> = {
  quote_supports: "quote supports the claim",
  quote_goes_further: "quote found, claim goes further",
  quote_not_checked: "quote found, not yet checked",
  endpoint_checked: "web address checked by code",
  source_cited: "quote not found",
  unverified: "unverified",
};

export type LabelInput = Pick<Claim, "evidence" | "check"> & Partial<Pick<Claim, "correctionKind">>;

/**
 * quote_confirmed splits three ways:
 *  - supports: the second check says supported (a repaired claim counts, because the repair made the claim fit its quote),
 *  - goes further: the second check says partly or not supported and the claim was not repaired,
 *  - not checked: no verdict.
 */
export function displayLabel(c: LabelInput): DisplayLabel {
  const l = c.evidence.label;
  if (l === "tested_by_person") return "unverified";
  if (l !== "quote_confirmed") return l;
  if (!c.check) return "quote_not_checked";
  if (c.check.verdict === "supported") return "quote_supports";
  return c.correctionKind === "split" || c.correctionKind === "better_quote" ? "quote_supports" : "quote_goes_further";
}

/** An endpoint check says what it found: a 2xx or 3xx answer opened, anything else did not. */
export function displayText(c: LabelInput): string {
  const d = displayLabel(c);
  if (d !== "endpoint_checked") return DISPLAY_TEXT[d];
  const s = c.evidence.endpoint?.status ?? null;
  return s !== null && s >= 200 && s < 400 ? "web address checked by code" : "web address did not open";
}

/** Count claims by displayed label. */
export function countDisplay(claims: LabelInput[]): Record<DisplayLabel, number> {
  const out = Object.fromEntries(DISPLAY_LABELS.map((l) => [l, 0])) as Record<DisplayLabel, number>;
  for (const c of claims) out[displayLabel(c)]++;
  return out;
}

/** What each displayed label means, in one plain line. Used on the evidence pages. */
export const DISPLAY_MEANING: Record<DisplayLabel, string> = {
  quote_supports: "Our code found the quote on the source page, and a second AI agreed that it states the claim.",
  quote_goes_further: "Our code found the quote on the source page, but the claim says more than the quote does.",
  quote_not_checked: "Our code found the quote on the source page. The second AI has not judged it.",
  endpoint_checked: "Our code opened a public web address and recorded the answer.",
  source_cited: "A source is named, but our code could not find the quote on it.",
  unverified: "No quote that proves this was found. Confirm it with the provider before you rely on it.",
};
