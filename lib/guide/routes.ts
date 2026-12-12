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
export function routeWhereProblem(r: { where: string }, sourceUrl: string, quote: string): string | null {
  const w = r.where.trim();
  if (!w) return "The route has no where. Give its address or command.";
  const bare = (u: string) => u.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  if (bare(w) === bare(sourceUrl) || quote.toLowerCase().includes(w.toLowerCase()) || quote.toLowerCase().includes(bare(w))) return null;
  return `The route's where ("${w}") is neither the page's address nor in the quote. Quote the passage that shows it, or use the page's address.`;
}
