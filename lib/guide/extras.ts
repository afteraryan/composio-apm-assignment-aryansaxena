/**
 * Extra fields of a method (Aryan, 12 December 2026): facts an agent chose to record about one method, each with its
 * own label and type, in place of fixed lists. The writer adds them from the docs ("The docs say"), the walkthrough
 * agent from trying the method ("Our agent found"). Code knows a small set of types it can display; a field of any
 * other type is kept and shown as plain text, never dropped. Pure.
 */
import { z } from "zod";

/** The types code can display. */
export const EXTRA_TYPES = ["text", "number", "yes_no", "money", "duration", "link", "list"] as const;
export type ExtraType = (typeof EXTRA_TYPES)[number];

export const ExtraSchema = z.object({
  label: z.string().describe("What the field is, in 1 to 5 plain words."),
  type: z.string().describe(`One of ${EXTRA_TYPES.join(", ")}.`),
  value: z.string().describe("The value as text. For list, one item per line. For yes_no, yes or no. For link, the address."),
});
export type Extra = z.infer<typeof ExtraSchema>;

/** The type code displays a field as: its own type when code knows it, else text. */
export const shownType = (e: Pick<Extra, "type">): ExtraType => ((EXTRA_TYPES as readonly string[]).includes(e.type.trim().toLowerCase()) ? (e.type.trim().toLowerCase() as ExtraType) : "text");

/** Fields with a label and a value, trimmed; empty ones go. Each label once (the first one kept). */
export function cleanExtras(list: Extra[] | null | undefined): Extra[] {
  const seen = new Set<string>();
  const out: Extra[] = [];
  for (const e of list ?? []) {
    const label = e.label.trim().replace(/\s+/g, " ");
    const value = e.value.trim();
    const key = label.toLowerCase();
    if (!label || !value || seen.has(key)) continue;
    seen.add(key);
    out.push({ label, type: e.type.trim().toLowerCase() || "text", value });
  }
  return out;
}

/** A field's value in plain words, for text views (the agent view, the run log). */
export function extraText(e: Extra): string {
  const t = shownType(e);
  if (t === "list") return e.value.split(/\n+/).map((s) => s.trim()).filter(Boolean).join(", ");
  if (t === "yes_no") return /^(?:y|yes|true)$/i.test(e.value.trim()) ? "yes" : /^(?:n|no|false)$/i.test(e.value.trim()) ? "no" : e.value.trim();
  return e.value.trim();
}
