import type { Claim, Guide } from "@/lib/guide/schema";
import { FACT_KEYS } from "@/lib/guide/schema";
import { listGuides, readGuide } from "@/lib/guide/store";

export type Located = { claim: Claim; where: string };

/** Every claim in a guide, with a plain description of where it appears. */
export function collectClaims(g: Guide): Located[] {
  const out: Located[] = [];
  const add = (claim: Claim | undefined | null, where: string) => {
    if (!claim) return;
    out.push({ claim, where });
    (claim.splitOff ?? []).forEach((d) => out.push({ claim: d, where: `${where}, detail with no quote` }));
  };
  add(g.composio?.claim, "Do you need your own OAuth app");
  add(g.oauth?.claim, "OAuth support");
  (g.oauth?.endpointClaims ?? []).forEach((c) => add(c, "OAuth support, endpoint check"));
  for (const k of FACT_KEYS) add(g.facts?.[k]?.claim, "Why this rating");
  (g.stages ?? []).forEach((s) => s.claims.forEach((c) => add(c, `Stage: ${s.stage}`)));
  for (const [k, t] of [["own account", g.time?.ownAccount], ["outside users", g.time?.outsideUsers]] as const) {
    if (!t) continue;
    add(t.providerStatedWait?.claim, `Time until ${k}, provider's stated wait`);
    add(t.developerReportedWait?.claim, `Time until ${k}, developer-reported wait`);
    (t.waitParts ?? []).forEach((p) => add(p.claim, `Time until ${k}, wait part: ${p.kind.replace("_", " ")}`));
  }
  (g.steps ?? []).forEach((s, i) => s.claims.forEach((c) => add(c, `Step ${i + 1}: ${s.title}`)));
  (g.blockers ?? []).forEach((b) => b.claims.forEach((c) => add(c, `Blocker: ${b.whatYouSee}`)));
  (g.alternateMethods ?? []).forEach((m) => {
    m.claims.forEach((c) => add(c, `Alternate method: ${m.name}`));
    add(m.readyToTest?.claim, `Alternate method: ${m.name}, ready to test`);
    add(m.cost?.claim, `Alternate method: ${m.name}, cost`);
  });
  (g.scopes ?? []).forEach((s) => add(s.claim, `Scope: ${s.name}`));
  (g.contacts ?? []).forEach((c) => add(c.claim, `Contact: ${c.name}`));
  (g.textClaims ?? []).forEach((c) => add(c, "Guide text"));
  return out;
}

/** Claims of one guide with repeats removed: the same claim can appear in two places. Every count uses this. */
export function uniqueClaims(g: Guide): Located[] {
  const seen = new Set<string>();
  return collectClaims(g).filter(({ claim: c }) => {
    const key = `${c.text}|${c.sourceUrl}|${c.quote}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/** Library guides only (outcome "guide"). */
export async function readAllGuides(): Promise<Guide[]> {
  const list = await listGuides();
  const guides = await Promise.all(list.map((s) => readGuide(s.slug).catch(() => null)));
  return guides.filter((g): g is Guide => !!g);
}
