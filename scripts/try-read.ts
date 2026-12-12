/**
 * Read pages with the full page reader by hand and show how each was read.
 *   npx tsx scripts/try-read.ts <url> [<url> ...]
 */
import { closeBrowser } from "../lib/agent/browser";
import { fetchPageText } from "../lib/agent/web";

async function main() {
  for (const url of process.argv.slice(2)) {
    const t0 = Date.now();
    const p = await fetchPageText(url);
    console.log(`== ${url}\n${((Date.now() - t0) / 1000).toFixed(1)}s ${p.checkable ? "READ" : "FAIL"} ${p.method} ${p.text.length} chars\nnote: ${p.note}\n`);
  }
}
main().finally(() => closeBrowser());
