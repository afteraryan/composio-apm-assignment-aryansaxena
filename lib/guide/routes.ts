/**
 * Ways to API access besides the guide's own route. Since 12 December 2026 the writer lists them as alternate methods
 * (lib/guide/alternate-methods.ts) and the walkthrough agent tries every one of them; older guides keep their route
 * list (RouteSchema), sorted in advance by a rule that is no longer used.
 */
import { z } from "zod";

export const RouteSchema = z.object({
  name: z.string(),
  gives: z.string(),
  where: z.string(),
  needs: z.array(z.string()),
  tryBy: z.enum(["code", "browser", "not_here"]),
  /** Why it is not tried here, in plain words. Null when it is tried. */
  why: z.string().nullable(),
  /** The proof: the quote and its page, from a claim that passed the quote check. */
  quote: z.string(),
  sourceUrl: z.string(),
  /** Who listed the way: "writer", or the searcher's statedBy in older guides. */
  statedBy: z.string(),
});
export type Route = z.infer<typeof RouteSchema>;

/** Why code refuses a way's "where" for a quote, or null: it must be the quote's page or stand in the quote. */
export function routeWhereProblem(r: { where: string }, sourceUrl: string, quote: string, pageText = ""): string | null {
  const w = r.where.trim();
  if (!w) return "The route has no where. Give its address or command.";
  const bare = (u: string) => u.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  // Anywhere on the page read counts: a contact or address often stands apart from the sentence quoted (13 December 2026).
  // A menu path may be written with ">" or an arrow: they count as the same.
  const arrows = (t: string) => t.toLowerCase().replace(/\s*(?:→|->|›|»|>)\s*/g, " > ");
  const shown = (t: string) => arrows(t).includes(arrows(w)) || t.toLowerCase().includes(bare(w));
  if (bare(w) === bare(sourceUrl) || shown(quote) || shown(pageText)) return null;
  return `The route's where ("${w}") is not the page's address and does not appear on the page. Use an address or command the page shows, or the page's address.`;
}
