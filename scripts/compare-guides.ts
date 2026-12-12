/**
 * Compare guides for the same providers made in different ways (for example browser off and on).
 *   npx tsx scripts/compare-guides.ts <label>=<guides dir> [<label>=<guides dir> ...] [--slugs=a,b,c]
 * Prints one block per provider: time, cost, pages read and how, answers found, open questions.
 */
import fs from "node:fs/promises";
import path from "node:path";

type G = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function summarise(g: G) {
  const pages: G[] = (g.pagesRead ?? []).filter((p: G) => p.readBy !== "composio_check");
  const methods: Record<string, number> = {};
  for (const p of pages) if (p.checkable) methods[p.method ?? "html"] = (methods[p.method ?? "html"] ?? 0) + 1;
  const facts = Object.values(g.facts ?? {}) as G[];
  const parts = [...(g.time?.ownAccount?.waitParts ?? []), ...(g.time?.outsideUsers?.waitParts ?? [])] as G[];
  const checker = g.verification?.checker ?? {};
  return {
    researchSeconds: Math.round((g.run?.durationMs ?? 0) / 1000),
    costUsd: g.run?.costUsd ?? null,
    turns: g.run?.turns ?? null,
    pagesTried: pages.length,
    pagesUnreadable: pages.filter((p) => !p.checkable).length,
    readMethods: methods,
    factsKnown: `${facts.filter((f) => f.answer && f.answer !== "unknown").length}/${facts.length}`,
    claims: g.verification?.totalClaims ?? null,
    quoteConfirmed: g.verification?.byLabel?.quote_confirmed ?? null,
    checker: `${checker.supported ?? 0} supported, ${checker.partlySupported ?? 0} partly, ${checker.notSupported ?? 0} not`,
    waitPartsWithFigure: parts.filter((p) => p.range).length,
    developerReports: parts.filter((p) => p.statedBy === "developer_report").length,
    staffPosts: parts.filter((p) => p.statedBy === "provider_staff_post").length,
    difficulty: g.difficulty?.rating ?? null,
    couldNotVerify: (g.couldNotVerify ?? []).map((c: G) => c.question),
    waits: parts.map((p) => `${p.gates}/${p.kind}: ${p.range ? `${p.range.min}-${p.range.max} ${p.range.unit}` : "no figure"} (${p.statedBy}${p.sourceDate ? `, ${p.sourceDate}` : ""})`),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const sets = args.filter((a) => !a.startsWith("--")).map((a) => a.split("=") as [string, string]);
  const slugArg = args.find((a) => a.startsWith("--slugs="))?.slice(8);
  const slugs = slugArg ? slugArg.split(",") : (await fs.readdir(sets[0][1])).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  const all: Record<string, Record<string, unknown>> = {};
  for (const slug of slugs) {
    console.log(`\n=== ${slug}`);
    for (const [label, dir] of sets) {
      const file = path.join(dir, `${slug}.json`);
      const g = JSON.parse(await fs.readFile(file, "utf8").catch(() => "null"));
      if (!g) {
        console.log(`  ${label}: no guide`);
        continue;
      }
      const s = summarise(g);
      (all[slug] ??= {})[label] = s;
      console.log(`  ${label}: research ${s.researchSeconds}s, $${s.costUsd}, ${s.turns} turns | pages ${s.pagesTried - s.pagesUnreadable}/${s.pagesTried} read ${JSON.stringify(s.readMethods)} | facts ${s.factsKnown} | claims ${s.claims}, quote ok ${s.quoteConfirmed}, checker ${s.checker} | waits with figure ${s.waitPartsWithFigure}, dev reports ${s.developerReports}, staff posts ${s.staffPosts} | difficulty ${s.difficulty}`);
      for (const w of s.waits) console.log(`      wait: ${w}`);
      for (const q of s.couldNotVerify) console.log(`      open: ${q}`);
    }
  }
  const out = args.find((a) => a.startsWith("--out="))?.slice(6);
  if (out) await fs.writeFile(out, JSON.stringify(all, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
