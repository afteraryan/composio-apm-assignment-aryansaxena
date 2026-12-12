/**
 * Test the walkthrough's browser agent with the real goal (register an OAuth app for Composio) on sites, with video,
 * using the Gmail inbox when GMAIL_* is in .env.local. Each attempt gets a labelled video in research/.
 * Usage: tsx scripts/compare/run-agent.ts typeform=Typeform=https://admin.typeform.com/signup notion=Notion=https://www.notion.so/signup
 */
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runBrowserAgent } from "../../lib/agent/browser-agent";
import { loadGmailSettings } from "../../lib/agent/local-env";

const FONT = "C\\:/Windows/Fonts/segoeui.ttf";
const BOLD = "C\\:/Windows/Fonts/segoeuib.ttf";
const seconds = (f: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
const safe = (s: string) => s.replace(/[\\:'%,]/g, " ");

async function main() {
  loadGmailSettings();
  console.log(`inbox: ${process.env.GMAIL_ADDRESS ? "Gmail" : "throwaway (mail.tm)"}`);
  for (const arg of process.argv.slice(2)) {
    const [slug, provider, ...rest] = arg.split("=");
    const url = rest.join("=");
    const dir = path.join("data", "runs", "compare", `${slug}-agent-${Date.now().toString(36)}`);
    await fs.mkdir(dir, { recursive: true });
    const plainEmail = process.env.PLAIN_EMAIL === "1";
    const r = await runBrowserAgent(slug, url, dir, { recordVideoDir: path.join(dir, "video"), goal: { provider, redirectUri: "https://backend.composio.dev/api/v3/toolkits/auth/callback" }, plainEmail });
    const outcome = r.stoppedByRule ? `stopped by rule (${r.stoppedByRule.text})` : (r.report?.outcome ?? "no report");
    console.log(`${slug}: ${outcome} | ${r.calls.length} actions | emails ${r.emailsReceived} | $${r.costUsd?.toFixed(3)} | ${Math.round(r.durationMs / 1000)} s`);
    console.log(`  ${r.report?.summary ?? r.failure}`);
    // Every tab's video, joined in the order they started, under one header.
    const videos = (await fs.readdir(path.join(dir, "video")).catch(() => [] as string[])).filter((f) => f.endsWith(".webm")).map((f) => path.join(dir, "video", f));
    if (!videos.length) continue;
    const stats = await Promise.all(videos.map(async (f) => ({ f, t: (await fs.stat(f)).birthtimeMs })));
    stats.sort((a, b) => a.t - b.t);
    const color = r.report?.outcome === "app_created" ? "0x7ee08f" : r.report?.outcome === "account_created" ? "0xa8d8ff" : "0xffc861";
    const head = (i: number) =>
      `[${i}:v]scale=1280:860,pad=1280:960:0:100:color=0x121212,drawtext=fontfile='${BOLD}':text='${safe(`${provider} . walkthrough agent . goal register an OAuth app${plainEmail ? " . email without +" : ""}`)}':x=24:y=14:fontsize=30:fontcolor=white,` +
      `drawtext=fontfile='${FONT}':text='${safe(`${outcome.toUpperCase()} . ${r.calls.length} actions . ${Math.round(r.durationMs / 1000)} s${stats.length > 1 ? ` . tab ${i + 1} of ${stats.length}` : ""}`)}':x=24:y=56:fontsize=22:fontcolor=${color},setsar=1[v${i}]`;
    const filter = [...stats.map((_, i) => head(i)), `${stats.map((_, i) => `[v${i}]`).join("")}concat=n=${stats.length}:v=1:a=0,format=yuv420p[out]`].join(";");
    const out = path.resolve("..", "..", "..", "research", `agent-${slug}-register-app${plainEmail ? "-plain-email" : ""}-${new Date().toISOString().slice(0, 10)}.mp4`);
    execFileSync("ffmpeg", ["-y", "-v", "error", ...stats.flatMap((s) => ["-i", s.f]), "-filter_complex", filter, "-map", "[out]", "-r", "25", "-c:v", "libx264", "-crf", "20", out]);
    console.log(`  video: ${out} (${Math.round(seconds(out))} s)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
