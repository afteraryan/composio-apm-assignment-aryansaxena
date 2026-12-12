/**
 * Render pages in the headless browser by hand and show what came back.
 *   npx tsx scripts/try-browser.ts <url> [<url> ...]
 */
import { closeBrowser, renderPage } from "../lib/agent/browser";
import { htmlToText } from "../lib/agent/web";

async function main() {
  for (const url of process.argv.slice(2)) {
    const t0 = Date.now();
    try {
      const r = await renderPage(url);
      const { text } = htmlToText(r.html);
      console.log(`== ${url}\n${((Date.now() - t0) / 1000).toFixed(1)}s status ${r.status} final ${r.finalUrl}\ntitle: ${r.title}\nhtml ${r.html.length} chars, text ${text.length} chars: ${JSON.stringify(text.slice(0, 300))}\n`);
    } catch (e) {
      console.log(`== ${url}\nERROR ${e}\n`);
    }
  }
}
main().finally(() => closeBrowser());
