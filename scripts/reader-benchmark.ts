/**
 * Compare page readers on real pages: every page a saved guide could not read, plus a sample of pages
 * that were read fine (to check nothing got worse and to measure the time each way costs).
 *
 *   npm run reader-bench                       new reader, browser off and browser fallback
 *   npm run reader-bench -- --old=<dir>        also the old reader, from a folder holding its web.ts and forums.ts
 *   npm run reader-bench -- --controls=10      how many readable pages to include (default 12)
 *
 * Writes a JSON file with one row per page and reader, and prints a summary.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { closeBrowser } from "../lib/agent/browser";
import { fetchPageText, type PageText } from "../lib/agent/web";

type Reader = { name: string; read: (url: string) => Promise<PageText>; env?: Record<string, string> };
type Row = { reader: string; group: "failed_before" | "control"; slug: string; url: string; ms: number; chars: number; checkable: boolean; method: string | null; note: string | null; sample: string };

async function corpus(controls: number) {
  const dir = path.join(process.cwd(), "data", "guides");
  const failed: { slug: string; url: string }[] = [];
  const ok: { slug: string; url: string }[] = [];
  for (const f of (await fs.readdir(dir)).filter((f) => f.endsWith(".json"))) {
    const g = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
    for (const p of g.pagesRead ?? []) {
      if (p.readBy === "composio_check") continue;
      (p.checkable ? ok : failed).push({ slug: g.slug, url: p.url });
    }
  }
  // Spread the controls over different guides.
  const picked: typeof ok = [];
  const seen = new Set<string>();
  for (const p of ok) if (!seen.has(p.slug) && picked.length < controls) (seen.add(p.slug), picked.push(p));
  return { failed, controls: picked };
}

async function main() {
  const args = process.argv.slice(2);
  const oldDir = args.find((a) => a.startsWith("--old="))?.slice(6);
  const nControls = Number(args.find((a) => a.startsWith("--controls="))?.slice(11) ?? 12);
  const out = args.find((a) => a.startsWith("--out="))?.slice(6) ?? "reader-benchmark.json";

  const readers: Reader[] = [];
  if (oldDir) {
    const mod = (await import(pathToFileURL(path.resolve(oldDir, "web.ts")).href)) as { fetchPageText: (u: string) => Promise<PageText> };
    readers.push({ name: "old reader", read: mod.fetchPageText });
  }
  readers.push({ name: "new, browser off", read: fetchPageText, env: { GUIDE_BROWSER: "off" } });
  readers.push({ name: "new, browser fallback", read: fetchPageText, env: { GUIDE_BROWSER: "fallback" } });
  readers.push({ name: "new, browser always", read: fetchPageText, env: { GUIDE_BROWSER: "always" } });

  const { failed, controls } = await corpus(nControls);
  const pages = [...failed.map((p) => ({ ...p, group: "failed_before" as const })), ...controls.map((p) => ({ ...p, group: "control" as const }))];
  console.log(`${failed.length} pages that failed before, ${controls.length} control pages, ${readers.length} readers`);

  const rows: Row[] = [];
  for (const r of readers) {
    for (const [k, v] of Object.entries(r.env ?? {})) process.env[k] = v;
    for (const p of pages) {
      const t0 = Date.now();
      const res = await r.read(p.url).catch((e) => ({ text: "", checkable: false, note: String(e), method: "none" }) as unknown as PageText);
      const ms = Date.now() - t0;
      rows.push({ reader: r.name, group: p.group, slug: p.slug, url: p.url, ms, chars: res.text.length, checkable: res.checkable, method: res.method ?? null, note: res.note, sample: res.text.slice(0, 160).replace(/\s+/g, " ") });
      console.log(`${r.name.padEnd(22)} ${p.group.padEnd(13)} ${(ms / 1000).toFixed(1).padStart(5)}s ${String(res.text.length).padStart(7)} ${res.checkable ? "READ " : "FAIL "} ${(res.method ?? "").padEnd(11)} ${p.url.slice(0, 90)}`);
    }
  }
  await fs.writeFile(out, JSON.stringify(rows, null, 2));

  console.log("\nSummary (pages read / pages, total seconds, median seconds per page):");
  for (const r of readers) {
    for (const g of ["failed_before", "control"] as const) {
      const sel = rows.filter((x) => x.reader === r.name && x.group === g);
      const ms = sel.map((x) => x.ms).sort((a, b) => a - b);
      const med = ms.length ? ms[Math.floor(ms.length / 2)] : 0;
      console.log(`  ${r.name.padEnd(22)} ${g.padEnd(13)} ${sel.filter((x) => x.checkable).length}/${sel.length}  ${(ms.reduce((a, b) => a + b, 0) / 1000).toFixed(0)}s  ${(med / 1000).toFixed(1)}s`);
    }
  }
  console.log(`\nRows written to ${out}`);
}

main()
  .then(() => closeBrowser())
  .catch(async (e) => {
    console.error(e);
    await closeBrowser();
    process.exit(1);
  });
