/**
 * Redo only the answer check on saved guides, starting from the answers as they were before the first answer
 * check (the commit before 35c1e9b), then recompute the tiers.
 *   npm run recheck-answers -- <slugs...>
 */
import { execSync } from "node:child_process";
import { checkAnswers, claimTexts } from "../lib/agent/answers";
import { FACT_KEYS } from "../lib/guide/schema";
import { allClaims, recomputeDerived } from "../lib/guide/recompute";
import { listGuides, readGuide, saveGuide } from "../lib/guide/store";

async function main() {
  const only = process.argv.slice(2);
  const slugs = (await listGuides()).map((g) => g.slug).filter((s) => only.length === 0 || only.includes(s));
  let cost = 0;
  for (const slug of slugs) {
    const g = (await readGuide(slug))!;
    const before = g.difficulty.rating + (g.difficulty.couldBeUpTo ? ` (up to ${g.difficulty.couldBeUpTo})` : "");
    let old: typeof g | null = null;
    try {
      old = JSON.parse(execSync(`git show "35c1e9b^:data/guides/${slug}.json"`, { encoding: "utf8", maxBuffer: 50_000_000, stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      /* a guide made after that commit has no earlier answers */
    }
    if (old) for (const k of FACT_KEYS) g.facts[k].answer = old.facts[k].answer;
    g.answerDowngrades = undefined;
    g.answerWeak = undefined;
    const claims = allClaims(g);
    const r = await checkAnswers(g, claimTexts([...claims, ...FACT_KEYS.map((k) => g.facts[k].claim)]));
    cost += r.costUsd;
    recomputeDerived(g);
    await saveGuide(g);
    console.log(`${slug}: downgraded ${r.downgraded.join("|") || "none"}, probable ${r.weak}, tier ${before} -> ${g.difficulty.rating}${g.difficulty.couldBeUpTo ? ` (up to ${g.difficulty.couldBeUpTo})` : ""}${r.problem ? `, problem: ${r.problem}` : ""}`);
  }
  console.log(`Cost: $${cost.toFixed(3)}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
