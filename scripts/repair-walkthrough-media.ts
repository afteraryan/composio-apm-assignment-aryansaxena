/**
 * One-off repair of saved walkthroughs made before 13 December 2026 (Aryan asked for it): a fetch of a settings file
 * or other data opened nothing in the agent's browser, but still kept a screenshot of whatever page was there, so
 * that action, and a method made only of such actions (the MCP server one), showed the wrong page.
 *
 * For each guide with a one-agent walkthrough, it removes the screenshot of every open_address call whose answer was
 * not a web page, with its file, and anything that pointed at it (a step's screen, a stage's screen, a key moment).
 * A method left with no screenshot loses its video (its file and its entry). That includes the primary method's video when the
 * sign-up never acted: it was the whole recording, kept under that name, showing the other methods. Nothing else changes. No model, no
 * network. Prints what it changed. Usage: npx tsx scripts/repair-walkthrough-media.ts [data folder] (default: data).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { playerOf, primaryName, videoFile } from "../lib/guide/walkthrough";

type Call = { id: string; tool: string; method?: string; output: string; screenshot?: string; after?: string; [k: string]: unknown };

/** A call that fetched data, not a web page: its screenshot shows the page that was there before. */
export const offPageShot = (c: Call) => c.tool === "open_address" && !!c.screenshot && !/Content type: (?:text\/html|application\/xhtml)/i.test(c.output);

async function main() {
  const data = process.argv[2] ?? "data";
  let guides = 0;
  let shots = 0;
  let videos = 0;
  for (const f of (await fs.readdir(path.join(data, "guides"))).filter((x) => x.endsWith(".json"))) {
    const file = path.join(data, "guides", f);
    const g = JSON.parse(await fs.readFile(file, "utf8"));
    const w = g.walkthrough;
    if (!w?.methodResults || !w.signUp?.calls) continue;
    const calls: Call[] = w.signUp.calls;
    const bad = calls.filter(offPageShot);
    if (!bad.length) continue;
    const media = path.join(data, "walkthroughs", g.slug);
    const gone = new Set<string>();
    for (const c of bad) {
      for (const k of ["screenshot", "after"] as const) {
        const name = c[k];
        if (typeof name === "string") {
          gone.add(name);
          await fs.rm(path.join(media, name), { force: true });
        }
        delete c[k];
      }
    }
    const badIds = new Set(bad.map((c) => c.id));
    if (Array.isArray(w.stepShots)) w.stepShots = w.stepShots.filter((s: { callId: string; screenshot: string }) => !badIds.has(s.callId) && !gone.has(s.screenshot));
    if (Array.isArray(w.stages)) for (const s of w.stages) if (s.screenshot && gone.has(s.screenshot)) s.screenshot = null;
    // A method with no screenshot left never showed its own page: its video goes.
    const dropped: string[] = [];
    if (Array.isArray(w.videos)) {
      w.videos = w.videos.filter((v: { method: string; file: string; moments?: { callId: string }[] }) => {
        if (v.moments) v.moments = v.moments.filter((m) => !badIds.has(m.callId));
        const own = calls.filter((c) => playerOf(c) === primaryName(v.method));
        if (own.some((c) => c.screenshot) || v.file !== videoFile(v.method)) return true;
        dropped.push(v.file);
        return false;
      });
    }
    for (const v of dropped) await fs.rm(path.join(media, v), { force: true });
    await fs.writeFile(file, JSON.stringify(g, null, 2) + "\n", "utf8");
    guides++;
    shots += bad.length;
    videos += dropped.length;
    console.log(`${g.slug}: removed ${bad.length} screenshot(s) of data fetches${dropped.length ? `; dropped ${dropped.join(", ")}` : ""}`);
  }
  console.log(`Done: ${guides} guides, ${shots} screenshots removed, ${videos} videos dropped.`);
}

if (process.argv[1]?.includes("repair-walkthrough-media")) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
