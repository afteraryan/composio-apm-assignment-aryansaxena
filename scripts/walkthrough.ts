/**
 * Run the one walkthrough agent on saved guides, one after another. Changes nothing in the guides. It calls a model and costs money.
 * Usage: tsx scripts/walkthrough.ts slack airtable
 * Each run is written to data/runs/walkthroughs/<slug>-<time>/: walkthrough.json, transcript.jsonl and the screenshots.
 */
import path from "node:path";
import { closeBrowser } from "../lib/agent/browser";
import { runWalkthrough } from "../lib/agent/walkthrough";
import { readGuide } from "../lib/guide/store";
import { loadGmailSettings } from "../lib/agent/local-env";

async function main() {
  // The Gmail inbox, as on the server; without it the agent gets a throwaway inbox that many sites refuse.
  loadGmailSettings();
  for (const slug of process.argv.slice(2)) {
    const g = await readGuide(slug);
    if (!g) {
      console.log(`${slug}: no guide`);
      continue;
    }
    const dir = path.join(process.env.GUIDES_DATA_DIR ?? "data", "runs", "walkthroughs", `${slug}-${Date.now().toString(36)}`);
    console.log(`${slug}: walking through, writing to ${dir}`);
    const { walkthrough: r, registration } = await runWalkthrough(g, dir);
    console.log(`${slug}: ${r.failure ?? "done"} | ${r.signUp?.calls.length ?? 0} calls | create by code: ${registration?.result ?? "none"} | $${r.costUsd?.toFixed(3) ?? "?"} | ${Math.round(r.durationMs / 1000)} s | stopped at step ${r.stoppedAtStep ?? "none"} | ${r.problems.length} problems found by code`);
    for (const p of r.problems) console.log(`  ${p.where}: ${p.what}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeBrowser());
