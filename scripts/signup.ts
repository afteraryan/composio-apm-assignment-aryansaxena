/**
 * The sign-up test: can an agent create a developer account by itself with a throwaway email? Local only.
 * Usage: tsx scripts/signup.ts calendly=https://calendly.com/signup notion=https://www.notion.so/signup
 * Each run is written to data/runs/signups/<slug>-<time>/ (signup.json, transcript, screenshots). The account's
 * details and the signed-in browser profile go to data/test-accounts/<slug>/ (never committed).
 */
import path from "node:path";
import { runSignup } from "../lib/agent/signup";

async function main() {
  for (const arg of process.argv.slice(2)) {
    const [slug, url] = arg.split("=");
    const dir = path.join(process.env.GUIDES_DATA_DIR ?? "data", "runs", "signups", `${slug}-${Date.now().toString(36)}`);
    console.log(`${slug}: signing up at ${url}, writing to ${dir}`);
    const r = await runSignup(slug, url, dir);
    console.log(`${slug}: ${r.report?.outcome ?? "no report"} | rule stop: ${r.stoppedByRule?.text ?? "none"} | emails ${r.emailsReceived}, links opened ${r.emailLinksOpened} | ${r.calls.length} calls | $${r.costUsd?.toFixed(3) ?? "?"} | ${Math.round(r.durationMs / 1000)} s${r.failure ? ` | failure: ${r.failure}` : ""}`);
    if (r.report) console.log(`  ${r.report.summary}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
