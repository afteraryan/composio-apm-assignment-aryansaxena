/** Run the combined agent (ours, screenshots only when the page changed) on sites, with video. Usage: tsx scripts/compare/run-combined.ts typeform=https://admin.typeform.com/signup */
import { promises as fs } from "node:fs";
import path from "node:path";
import { runSignup } from "../../lib/agent/signup";

async function main() {
  for (const arg of process.argv.slice(2)) {
    const [slug, url] = arg.split("=");
    const dir = path.join("data", "runs", "compare", `${slug}-combined-${Date.now().toString(36)}`);
    await fs.mkdir(dir, { recursive: true });
    const r = await runSignup(`${slug}-combined`, url, dir, { recordVideoDir: path.join(dir, "video"), vision: "on_change" });
    const images = r.calls.filter((c) => !c.output.includes("(No new screenshot")).length;
    console.log(`${slug}: combined: ${r.report?.outcome ?? "no report"} | stop: ${r.stoppedByRule?.text ?? "none"} | ${r.calls.length} actions | ${images} with a screenshot | $${r.costUsd?.toFixed(3)} | ${Math.round(r.durationMs / 1000)} s | ${dir}`);
    console.log(`  ${r.report?.summary ?? r.failure}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
