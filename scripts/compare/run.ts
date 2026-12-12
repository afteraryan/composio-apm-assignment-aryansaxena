/**
 * Compare our sign-up agent with the toolset-style agent on the same site, and render both videos side by side.
 * Usage: tsx scripts/compare/run.ts miro=https://miro.com/signup/ typeform=https://admin.typeform.com/signup
 * Output in data/runs/compare/<slug>-<time>/: ours/ and toolset/ (videos and results) and side-by-side.mp4.
 */
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runSignup } from "../../lib/agent/signup";
import { runToolsetSignup } from "./toolset-signup";

const FONT = "C\\:/Windows/Fonts/segoeui.ttf";

async function video(dir: string): Promise<string | null> {
  const files = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".webm"));
  let best: { f: string; size: number } | null = null;
  for (const f of files) {
    const size = (await fs.stat(path.join(dir, f))).size;
    if (!best || size > best.size) best = { f, size };
  }
  return best ? path.join(dir, best.f) : null;
}
const seconds = (f: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
const label = (s: string) => s.replace(/[\\:'%,]/g, " ");

async function main() {
  for (const arg of process.argv.slice(2)) {
    const [slug, url] = arg.split("=");
    const root = path.join("data", "runs", "compare", `${slug}-${Date.now().toString(36)}`);
    const oursDir = path.join(root, "ours");
    const toolDir = path.join(root, "toolset");
    await fs.mkdir(oursDir, { recursive: true });
    await fs.mkdir(toolDir, { recursive: true });

    console.log(`${slug}: our agent...`);
    const a = await runSignup(`${slug}-ours`, url, oursDir, { recordVideoDir: path.join(oursDir, "video") });
    console.log(`${slug}: ours: ${a.report?.outcome ?? "no report"} | stop: ${a.stoppedByRule?.text ?? "none"} | ${a.calls.length} actions | $${a.costUsd?.toFixed(3)} | ${Math.round(a.durationMs / 1000)} s`);
    console.log(`  ${a.report?.summary ?? a.failure}`);

    console.log(`${slug}: toolset-style agent...`);
    const t0 = Date.now();
    const b = await runToolsetSignup(slug, url, toolDir, path.join(toolDir, "video"));
    console.log(`${slug}: toolset: ${b.report?.outcome ?? "no report"} | stop: ${b.stopped ?? "none"} | ${b.calls.length} actions | $${b.costUsd?.toFixed(3)} | ${Math.round((Date.now() - t0) / 1000)} s`);
    console.log(`  ${b.report?.summary ?? b.failure}`);

    const va = await video(path.join(oursDir, "video"));
    const vb = await video(path.join(toolDir, "video"));
    if (!va || !vb) {
      console.log(`${slug}: a video is missing (${va}, ${vb})`);
      continue;
    }
    const [da, db] = [seconds(va), seconds(vb)];
    const longest = Math.max(da, db);
    const side = (i: number, d: number, title: string, sub: string) =>
      `[${i}:v]scale=960:-2,tpad=stop_mode=clone:stop_duration=${(longest - d + 1).toFixed(2)},pad=960:iw*0+645+90:0:90:color=0x121212,` +
      `drawtext=fontfile='${FONT}':text='${label(title)}':x=20:y=14:fontsize=30:fontcolor=white,` +
      `drawtext=fontfile='${FONT}':text='${label(sub)}':x=20:y=54:fontsize=20:fontcolor=0xbbbbbb[v${i}]`;
    const out = path.join(root, "side-by-side.mp4");
    const filter = [
      side(0, da, "Our agent", `${a.report?.outcome ?? "no report"} . ${a.calls.length} actions . ${Math.round(da)} s`),
      side(1, db, "Anthropic toolset style", `${b.report?.outcome ?? "no report"} . ${b.calls.length} actions . ${Math.round(db)} s`),
      "[v0][v1]hstack=inputs=2,format=yuv420p[out]",
    ].join(";");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", va, "-i", vb, "-filter_complex", filter, "-map", "[out]", "-r", "25", "-c:v", "libx264", "-crf", "20", out]);
    console.log(`${slug}: side by side in ${out}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
