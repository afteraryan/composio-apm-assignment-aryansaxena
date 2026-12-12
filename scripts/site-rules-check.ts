/**
 * For pages on sites that have their own rule in forums.ts, compare what the site rule gives with what the
 * generic reader gives (plain HTML, then a headless browser). Used to decide which site rules are needed.
 *   npx tsx scripts/site-rules-check.ts <url> [<url> ...]
 */
import { closeBrowser, renderPage } from "../lib/agent/browser";
import { plainDataText } from "../lib/agent/forums";
import { htmlToText, safeGet } from "../lib/agent/web";

const DATE = /\b(20\d\d-\d\d-\d\d|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2},? 20\d\d|\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* 20\d\d|\d+ (years?|months?|days?|hours?) ago)\b/gi;

function describe(text: string) {
  return `${String(text.length).padStart(7)} chars, ${String((text.match(DATE) ?? []).length).padStart(3)} dates`;
}

async function main() {
  for (const url of process.argv.slice(2)) {
    console.log(`== ${url}`);
    const t0 = Date.now();
    const rule = await plainDataText(url, { detectDiscourse: false }).catch((e) => ({ text: `ERROR ${e}`, title: null, note: "" }));
    console.log(`  site rule : ${describe(rule?.text ?? "")}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const t1 = Date.now();
    const plain = await safeGet(url).catch(() => null);
    const pt = plain ? htmlToText(plain.body).text : "";
    console.log(`  plain HTML: ${describe(pt)}  ${((Date.now() - t1) / 1000).toFixed(1)}s  HTTP ${plain?.status ?? "error"}`);
    const t2 = Date.now();
    const b = await renderPage(url).catch(() => null);
    const bt = b ? htmlToText(b.html).text : "";
    console.log(`  browser   : ${describe(bt)}  ${((Date.now() - t2) / 1000).toFixed(1)}s  HTTP ${b?.status ?? "error"}  title: ${b?.title?.slice(0, 60)}`);
    const words = (rule?.text ?? "").replace(/\[Post \d+\][^\n]*\n/g, " ").split(/\s+/).filter((w) => w.length > 6).slice(0, 400);
    const inBrowser = words.filter((w) => bt.includes(w)).length;
    console.log(`  browser text has ${inBrowser} of ${words.length} long words from the site rule's text`);
  }
}
main().finally(() => closeBrowser());
