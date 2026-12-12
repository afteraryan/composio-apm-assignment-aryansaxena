/**
 * For tests: a saved guide turned back into the agent's answer format, where each text section has its own claims.
 * Each section gets the whole shared textClaims list, so every mark keeps pointing to the same claim.
 */
import type { AgentGuide } from "./schema";

type Stored = {
  textClaims?: unknown[];
  overview: object | null;
  overallDifficulty: object | null;
  timeNotes: string | null;
  costNotes: string | null;
  otherWays?: string | null;
  alternateMethods?: { name: string; description: string; where: string; extras?: { label: string; type: string; value: string }[]; claims: unknown[] }[];
  beforeYouStart: string[];
};

export function answerFromGuide(g: Stored & Record<string, unknown>): AgentGuide {
  const { textClaims: _shared, otherWays: _older, ...rest } = g;
  const claims = g.textClaims ?? [];
  const notes = (text: string | null) => (text === null ? null : { text, claims });
  return {
    ...rest,
    overview: g.overview && { ...g.overview, claims },
    overallDifficulty: g.overallDifficulty && { ...g.overallDifficulty, claims },
    timeNotes: notes(g.timeNotes) ?? { text: "", claims: [] },
    costNotes: notes(g.costNotes) ?? { text: "", claims: [] },
    // Each method keeps its own claims, without the fields code adds.
    alternateMethods: (g.alternateMethods ?? []).map((m) => ({ name: m.name, description: m.description, where: m.where, extras: m.extras ?? [], claims: m.claims })),
    beforeYouStart: { items: g.beforeYouStart ?? [], claims },
    // Saved guides from before contacts were collected have none; the writer must always answer the list.
    contacts: g.contacts ?? [],
  } as unknown as AgentGuide;
}
