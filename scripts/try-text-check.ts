/**
 * Try the text check on saved guides without saving anything.
 *   npx tsx scripts/try-text-check.ts gmail slack
 * Removes what the earlier text check added (unverified claims "The guide says this, ..." at the end of each claim
 * list, and their marks), runs the current text check, and prints what each found unproven.
 */
import { checkText } from "../lib/agent/text-check";
import { countMarks, mapCitable, unmarkedParts } from "../lib/guide/references";
import { readGuide } from "../lib/guide/store";
import type { Claim, Guide } from "../lib/guide/schema";

const ADDED = "The guide says this, but none of its quotes states it.";
const isAdded = (c: Claim) => c.evidence.note === ADDED;

async function main() {
  let cost = 0;
  for (const slug of process.argv.slice(2)) {
    const g = (await readGuide(slug))!;
    const old = [...(g.textClaims ?? []), ...g.steps.flatMap((s) => s.claims), ...g.blockers.flatMap((b) => b.claims)].filter(isAdded).map((c) => c.text);
    // Drop the added claims from every list and renumber the marks that count in that list.
    const kept = new Map<unknown[], number[]>();
    const keep = (list: Claim[]) => {
      let n = 0;
      const out = list.filter((c) => !isAdded(c));
      kept.set(out, list.map((c) => (isAdded(c) ? 0 : ++n)));
      return out;
    };
    const lists: Guide = { ...g, textClaims: keep(g.textClaims ?? []), steps: g.steps.map((s) => ({ ...s, claims: keep(s.claims) })), blockers: g.blockers.map((b) => ({ ...b, claims: keep(b.claims) })) };
    const base = mapCitable(lists, (text, claims) => text.replace(/\[\[(\d+)\]\]/g, (_, d: string) => {
      const to = kept.get(claims)?.[Number(d) - 1] ?? Number(d);
      return to ? `[[${to}]]` : "";
    }));
    const unmarked = unmarkedParts(base);
    const r = await checkText(base);
    cost += r.costUsd;
    console.log(`\n=== ${slug} (run ${g.runId}) ===`);
    console.log(`Parts checked: ${r.checked}, of them lines with no mark: ${unmarked.length}. Cost $${r.costUsd.toFixed(3)}. Problem: ${r.problem ?? "none"}`);
    console.log(`\nEarlier text check called ${old.length} unproven:`);
    old.forEach((t) => console.log(`  - ${t}`));
    console.log(`Marks added: ${countMarks(r.guide) - countMarks(base)} (to unverified claims: ${r.added.length}; the rest point to other claims that prove it).`);
    console.log(`\nThis text check calls ${r.added.length} unproven:`);
    r.added.forEach((c) => console.log(`  - ${c.text}`));
    console.log(`\nLines with no mark (${unmarked.length}):`);
    unmarked.forEach((p) => console.log(`  - ${p.part.slice(0, 140)}`));
  }
  console.log(`\nTotal cost $${cost.toFixed(3)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
