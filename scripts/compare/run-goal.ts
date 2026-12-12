/**
 * All three agents on one site with the same real goal (register an OAuth app for Composio), then a three-way video.
 * Usage: tsx scripts/compare/run-goal.ts typeform "Typeform" https://admin.typeform.com/signup
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { runSignup, type AppGoal } from "../../lib/agent/signup";
import { runToolsetSignup } from "./toolset-signup";

async function main() {
  const [slug, provider, url] = process.argv.slice(2);
  const goal: AppGoal = { provider, redirectUri: "https://backend.composio.dev/api/v3/toolkits/auth/callback" };
  const root = path.join("data", "runs", "compare", `${slug}-goal-${Date.now().toString(36)}`);
  const line = (name: string, outcome: string | undefined, actions: number, cost: number | null, s: number, summary: string | null | undefined) =>
    console.log(`${name}: ${outcome ?? "no report"} | ${actions} actions | $${cost?.toFixed(3)} | ${s} s\n  ${summary}`);
  for (const [name, vision] of [["ours", "every_action"], ["combined", "on_change"]] as const) {
    const dir = path.join(root, name);
    await fs.mkdir(dir, { recursive: true });
    const r = await runSignup(`${slug}-${name}`, url, dir, { recordVideoDir: path.join(dir, "video"), vision, goal });
    line(name, r.report?.outcome, r.calls.length, r.costUsd, Math.round(r.durationMs / 1000), r.report?.summary ?? r.failure);
  }
  const dir = path.join(root, "toolset");
  const t0 = Date.now();
  const b = await runToolsetSignup(slug, url, dir, path.join(dir, "video"), goal);
  line("toolset", b.report?.outcome, b.calls.length, b.costUsd, Math.round((Date.now() - t0) / 1000), b.report?.summary ?? b.failure);
  console.log(`folder: ${root}`);
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
