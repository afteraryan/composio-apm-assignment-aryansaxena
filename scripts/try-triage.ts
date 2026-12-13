/**
 * Try the steps that run before any research, on a list of typed names, without starting a run or saving anything:
 * the free checks, the saved-guide check, the free spelling check against the library, then triage (a small model
 * call with up to two web searches). The same functions runGuide uses, in the same order.
 *
 * Costs a few cents per name that reaches triage. Ask Aryan before running it.
 *   npx tsx scripts/try-triage.ts [--library-from <site>] [--exact] "name one" "name two" ...
 * --exact tries each name as after "No, research what I typed": the free spelling check is skipped.
 * --library-from reads the library list from a site's /api/guides (a free read), for example the live site, so the
 * spelling check sees the same guides as there. Without it the local data/guides is used.
 */
import { freeMisspelling, precheck, slugify, spellingCandidates, triage, type LibraryName } from "../lib/agent/triage";
import { listGuides, readGuide } from "../lib/guide/store";

const shortName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "") || name;

async function libraryFrom(site: string | null): Promise<LibraryName[]> {
  if (!site) return (await listGuides()).map((g) => ({ name: shortName(g.name), slug: g.slug }));
  const list = (await (await fetch(`${site.replace(/\/$/, "")}/api/guides`)).json()) as { name: string; slug: string; outcome: string }[];
  return list.filter((g) => g.outcome === "guide").map((g) => ({ name: shortName(g.name), slug: g.slug }));
}

type Row = { typed: string; stage: string; answer: string; costUsd: number; seconds: number; reason?: string; searches?: string[]; site?: string | null };

async function tryOne(typed: string, library: LibraryName[], slugs: Set<string>, exact: boolean): Promise<Row> {
  const t0 = Date.now();
  const row = (stage: string, answer: string, costUsd = 0): Row => ({ typed, stage, answer, costUsd, seconds: (Date.now() - t0) / 1000 });
  const pre = precheck(typed);
  if (pre) return row("free check", `refused: ${pre}`);
  const direct = slugify(typed);
  if (direct && (slugs.has(direct) || (await readGuide(direct)))) return row("saved guide", `opens /guides/${direct}`);
  const question = exact ? null : freeMisspelling(typed, library);
  if (question?.type === "did_you_mean") return row("free spelling check", `did you mean ${question.name}? (${question.inLibrary ? "library guide" : "no guide yet"})`);
  const t = await triage(typed, { exact, candidates: spellingCandidates(typed, library), librarySlugs: slugs });
  const answer = t.ok
    ? `provider: ${t.name} -> slug ${t.slug}${slugs.has(t.slug) ? " (saved guide, free)" : " (new run)"}${t.website ? `, ${t.website}` : ""}, docs: ${t.docsUrlGuess ?? "none"}${t.fallback ? " [fallback: model call failed]" : ""}`
    : t.ask?.type === "did_you_mean"
      ? `did you mean ${t.ask.name}?${t.ask.inLibrary ? " (library guide)" : ""} (${t.ask.about ?? "no description"})`
      : t.ask?.type === "need_link"
        ? "not found: asks for a link"
        : t.ask?.type === "no_app"
          ? `website, no app: ${t.ask.name} (${t.ask.about ?? "no description"})`
        : `refused: ${t.message}`;
  return { ...row("triage", answer, t.costUsd), reason: t.reason, searches: t.searches, site: t.site ?? null };
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--library-from");
  const site = at >= 0 ? args[at + 1] : null;
  const exact = args.includes("--exact");
  const names = args.filter((a, i) => a !== "--exact" && (at < 0 || (i !== at && i !== at + 1)));
  const library = await libraryFrom(site);
  const slugs = new Set(library.map((l) => l.slug));
  console.log(`Library: ${library.length} guides${site ? ` from ${site}` : ""}. Names: ${names.length}.`);
  const rows: Row[] = [];
  // Three at a time: quicker than one by one, gentle on the login's rate limit.
  for (let i = 0; i < names.length; i += 3) {
    const batch = await Promise.all(names.slice(i, i + 3).map((n) => tryOne(n, library, slugs, exact).catch((e): Row => ({ typed: n, stage: "error", answer: String(e), costUsd: 0, seconds: 0 }))));
    for (const r of batch) console.log(`${JSON.stringify(r.typed).padEnd(44)} ${r.stage.padEnd(20)} $${r.costUsd.toFixed(3)} ${r.seconds.toFixed(1)}s  ${r.answer}${r.reason ? `\n${" ".repeat(46)}reason: ${r.reason}` : ""}${r.searches?.length ? `\n${" ".repeat(46)}searched: ${r.searches.map((q) => JSON.stringify(q)).join(", ")}` : ""}${r.site ? `\n${" ".repeat(46)}page opened: ${r.site}` : ""}`);
    rows.push(...batch);
  }
  const paid = rows.filter((r) => r.stage === "triage");
  const total = paid.reduce((a, r) => a + r.costUsd, 0);
  console.log(`\nReached triage: ${paid.length}. Triage cost $${total.toFixed(3)} (average $${(total / Math.max(1, paid.length)).toFixed(3)}), average ${(paid.reduce((a, r) => a + r.seconds, 0) / Math.max(1, paid.length)).toFixed(1)}s.`);
}

void main();
