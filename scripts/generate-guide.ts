/**
 * Generate a guide from the command line, without the browser.
 *   npm run guide -- "<app name>"
 *   npm run guide -- "<app website>" --refresh
 *   npm run guide -- "<app name>" --refresh --browser=off     (also: fallback, the default, or always)
 */
import { closeBrowser } from "../lib/agent/browser";
import { runGuide } from "../lib/agent/run";
import { guideToMarkdown } from "../lib/guide/markdown";

async function main() {
  const args = process.argv.slice(2);
  const browserArg = args.find((a) => a.startsWith("--browser="));
  if (browserArg) process.env.GUIDE_BROWSER = browserArg.slice("--browser=".length);
  const refresh = args.includes("--refresh");
  const input = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (!input) {
    console.error('Usage: npm run guide -- "<app name or website>" [--refresh]');
    process.exit(2);
  }
  const t0 = Date.now();
  const start = await runGuide(input, {
    refresh,
    onEvent: (e) => console.log(`[${(e.elapsedMs / 1000).toFixed(1).padStart(6)}s] ${e.kind.padEnd(12)} ${e.message}`),
  });
  if (!start.ok) {
    console.error(start.error);
    process.exit(1);
  }
  console.log(`Run ${start.runId} (${start.mode}) for slug ${start.slug}`);
  const outcome = await start.finished;
  if (!outcome.ok) {
    console.error(outcome.error);
    process.exit(1);
  }
  const g = outcome.guide;
  console.log("\n" + "=".repeat(60));
  console.log(`Status: ${g.status}   Rating: ${g.difficulty.rating}${g.difficulty.couldBeUpTo ? ` (could be up to ${g.difficulty.couldBeUpTo})` : ""}`);
  console.log(`Claims: ${g.verification.totalClaims}  by label: ${JSON.stringify(g.verification.byLabel)}  page not checkable: ${g.verification.pageNotCheckable}`);
  console.log(`Checker: ${JSON.stringify(g.verification.checker)}`);
  console.log(`Estimated cost: $${g.run.costUsd}  Research time: ${(g.run.durationMs / 1000).toFixed(0)}s  Total: ${((Date.now() - t0) / 1000).toFixed(0)}s  Turns: ${g.run.turns}`);
  console.log(`Saved: data/guides/${g.slug}.json`);
  if (args.includes("--markdown")) console.log("\n" + guideToMarkdown(g));
}

main()
  .then(() => closeBrowser())
  .catch((e) => {
  console.error(e);
  process.exit(1);
});
