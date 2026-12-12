/**
 * Re-run the second check and the correction step on saved guides, then recompute the difficulty and counts.
 *   npm run recheck                 all guides
 *   npm run recheck -- slack zoom   some guides
 *
 * Every claim whose quote was found on its page is checked (the same rule as a new run), and only those without
 * a verdict yet. Then each yes or no fact answer is checked against its final claim and set to unknown if the claim
 * no longer supports it, and the tier is recomputed. Raw page text was not saved with old runs, so the cited pages
 * are read again with the project's own page reader (plain HTTP, no model). If a page cannot be read, the
 * saved excerpt around the quote is used. Models: the cheap checker model only, no web tools.
 */
import { checkClaims, pickSample, requiredClaimIds, shareVerdicts } from "../lib/agent/checker";
import { checkAnswers, claimTexts } from "../lib/agent/answers";
import { repairClaims, resetCorrections } from "../lib/agent/correct";
import { slotsOf } from "../lib/guide/slots";
import { fetchPageText, type PageText } from "../lib/agent/web";
import { findQuote } from "../lib/guide/quote-check";
import { allClaims, recomputeDerived } from "../lib/guide/recompute";
import { listGuides, readGuide, saveGuide } from "../lib/guide/store";
import { FACT_KEYS, type Claim } from "../lib/guide/schema";

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const slugs = (await listGuides()).map((g) => g.slug).filter((s) => only.length === 0 || only.includes(s));
  let cost = 0;
  const totals = { checked: 0, better: 0, split: 0, unverified: 0, unknown: 0, downgraded: 0 };
  for (const slug of slugs) {
    const g = (await readGuide(slug))!;
    // Redo earlier corrections from the first wording under the current rules.
    const reset = resetCorrections(allClaims(g));
    const claims = allClaims(g);
    const required = new Set([...requiredClaimIds(g), ...reset.map((c) => c.id)]);
    const sample = pickSample(claims, required);
    const tierBefore = g.difficulty.rating + (g.difficulty.couldBeUpTo ? ` (up to ${g.difficulty.couldBeUpTo})` : "");

    const pages = new Map<string, PageText>();
    for (const url of new Set(claims.filter((c) => c.sourceUrl && c.quote).map((c) => c.sourceUrl!))) {
      pages.set(url, await fetchPageText(url).catch(() => ({ text: "", checkable: false }) as PageText));
    }
    const passageFor = (c: Claim): string | null => {
      const page = c.sourceUrl ? pages.get(c.sourceUrl) : undefined;
      const wide = page?.checkable && c.quote ? findQuote(page.text, c.quote, 700).excerpt : null;
      return wide ?? c.evidence.excerpt;
    };

    const before = claims.filter((c) => c.check).length;
    const r1 = await checkClaims(sample, passageFor, g.provider.name);
    shareVerdicts(claims);
    const slots = slotsOf(g);
    const r2 = await repairClaims(claims, {
      passageFor,
      pages: () => [...pages.entries()].filter(([, p]) => p.checkable).map(([url, p]) => ({ url, text: p.text })),
      slotFor: (c) => slots.get(c),
      ignore: [g.provider.name],
      provider: g.provider.name,
    });
    const r3 = await checkAnswers(g, claimTexts([...claims, ...FACT_KEYS.map((k) => g.facts[k].claim)]));
    totals.checked += sample.length;
    totals.downgraded += r3.downgraded.length;
    totals.better += r2.betterQuote;
    totals.split += r2.split;
    totals.unverified += r2.unverified;
    totals.unknown += r2.setUnknown;
    cost += r1.costUsd + r2.costUsd + r3.costUsd;
    recomputeDerived(g);
    await saveGuide(g);
    console.log(
      `${slug}: checked ${sample.length} new claims (had ${before}), better quote ${r2.betterQuote}, split ${r2.split}, unverified ${r2.unverified}, unknown ${r2.setUnknown}, answers downgraded ${r3.downgraded.join("|") || "none"}, tier ${tierBefore} -> ${g.difficulty.rating}${g.difficulty.couldBeUpTo ? ` (up to ${g.difficulty.couldBeUpTo})` : ""}` +
        `${r1.problem || r2.problem || r3.problem ? `, problem: ${r1.problem ?? r2.problem ?? r3.problem}` : ""}`,
    );
  }
  console.log(`Totals: ${JSON.stringify(totals)}`);
  console.log(`Model cost: $${cost.toFixed(3)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
