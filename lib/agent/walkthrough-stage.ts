/**
 * The walkthrough as a stage of the guide run, here and on the server. GUIDE_WALKTHROUGH=off switches it off.
 * It never fails the run: on any trouble the guide is saved without a walkthrough.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Guide } from "../guide/schema";
import { PLAYERS, playerOf, stagesOf, stepShots, videoFile, videoMoments, type LoggedCall, type Walkthrough, type WalkthroughEventData } from "../guide/walkthrough";
import { MethodCast, cutStretches, joinedMs, methodStretches, onVideoClock } from "./live-cast";
import { WALKTHROUGHS_DIR, withCurrentRules } from "../guide/walkthrough-store";
import { isSafeId } from "../guide/store";
import { spendConfig } from "../spend/config";
import type { Emit } from "./context";
import { runWalkthrough, type Caster } from "./walkthrough";
import { afterCuts, cutNotice, keepWhole, type Clip, type VideoNotice } from "./video-events";
import type { RegistrationCheck } from "../guide/registration";

/** On unless GUIDE_WALKTHROUGH is "off" (Aryan, 11 December 2026: it runs on the live site). */
export const walkthroughOn = () => process.env.GUIDE_WALKTHROUGH !== "off";
const DATA_DIR = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");
/** Start only with this much of the run's time limit left, so the walkthrough can never make the run time out. */
const MIN_LEFT_MINUTES = 6;

/** One plain line for a finished call, for the run log. */
export function callLine(c: LoggedCall): string {
  const url = typeof c.input.url === "string" ? c.input.url : "";
  if (c.tool === "create_by_code_result") return "Read the result of asking the provider to create an app by code";
  if (c.tool === "register_app") return `${c.input.method ? `${String(c.input.method)}: ` : ""}asked our code to register an app at ${String(c.input.address ?? "an address")}${c.output.includes("Refused") ? ", and code refused" : ""}`;
  if (/^s\d+$/.test(c.id)) {
    const stop = c.output.includes("STOPPED BY RULE") ? ", and a person is needed here" : c.output.includes("TIME UP") ? ", and this method's time is up" : "";
    const who = playerOf(c) === PLAYERS.primary ? "Sign-up" : playerOf(c) === PLAYERS.browser ? "Checking the guide's steps" : playerOf(c);
    const words: Record<string, string> = {
      open_address: `fetched ${url}`,
      read_doc: `read ${url}${typeof c.input.find === "string" ? `, looking for "${c.input.find}"` : ""}`, screenshot: "looked at the page", read_page: "read the page's controls", get_page_text: "read the page's text", left_click: "clicked", form_input: "filled a field", type: `typed ${String(c.input.text ?? "").startsWith("{{") ? "the password" : "a value"}`, key: `pressed ${String(c.input.text ?? "a key")}`, scroll: "scrolled", scroll_to: "scrolled to a field", navigate: `opened ${url}`, check_inbox: "checked the inbox", open_email_link: "opened the link in the confirmation email", list_tabs: "listed the tabs", switch_tab: "moved to another tab", zoom: "zoomed in", wait: "waited", finish_method: "said this method is finished" };
    if (words[c.tool]) return `${who}: ${words[c.tool]}${stop}`;
  }
  if (c.tool === "look") return `Sign-up: looked at the page${c.output.includes("STOPPED BY RULE") ? ", and a person is needed here" : ""}`;
  if (c.tool === "click" || c.tool === "tick" || c.tool === "choose") return `Sign-up: ${c.output.split("\n")[0]}`;
  if (c.tool === "type") return `Sign-up: typed the ${String(c.input.kind ?? "value").replaceAll("_", " ")}`;
  if (c.tool === "check_inbox") return "Sign-up: checked the inbox";
  if (c.tool === "open_email_link") return "Sign-up: opened the link in the confirmation email";
  if (c.tool === "go_to") return `Sign-up: opened ${url}`;
  if (c.tool === "look_at_page") return `Looked at ${url}${c.verdict ? `: ${c.verdict.replaceAll("_", " ")}` : ""}`;
  if (c.tool === "read_page") return `Read ${url}${typeof c.input.find === "string" ? `, looking for "${c.input.find}"` : ""}`;
  return `Opened ${url}`;
}

export async function walkthroughStage(guide: Guide, runId: string, emit: Emit, runStartedMs: number): Promise<{ walkthrough: Walkthrough; costUsd: number; registration?: RegistrationCheck | null } | null> {
  const say = (message: string, data: WalkthroughEventData) => emit("walkthrough", message, { data: data as unknown as Record<string, unknown>, agent: "walkthrough" });
  try {
    const leftMinutes = spendConfig().runMaxMinutes - (Date.now() - runStartedMs) / 60_000;
    if (leftMinutes < MIN_LEFT_MINUTES) {
      emit("warning", "The walkthrough was skipped: too little of the run's time limit was left.");
      return null;
    }
    emit("status", "Our walkthrough agent is trying every method in the guide, one at a time", { agent: "walkthrough" });
    const dir = path.join(DATA_DIR, "runs", "walkthroughs", runId);
    // Screenshots go to the guide's folder as soon as they are taken, so the page can show them during the run. Old
    // ones are removed only at the end, once this walkthrough has a result, so a run that is cut off leaves them.
    if (!isSafeId(guide.slug)) throw new Error(`Unsafe slug: ${guide.slug}`);
    const shots = path.join(WALKTHROUGHS_DIR, guide.slug);
    await fs.mkdir(shots, { recursive: true });
    // Each method's browser is live on the run page while it works, and becomes a video as soon as the method ends,
    // while the next method starts. The video is made in the run's folder, then moved next to the screenshots.
    const videos: (Omit<NonNullable<Walkthrough["videos"]>[number], "moments"> & { startedAtMs: number; frameTimes?: number[] })[] = [];
    const finishing: Promise<void>[] = [];
    // The one agent has one browser. Its live view is announced for each method as the agent moves to it, so the run
    // page shows it under the method that is working now. The per-method videos are cut at the end.
    const liveUrl = `/api/walkthrough-live/${runId}`;
    let browserLive = false;
    let liveMethod: string | null = null;
    const announced = new Set<string>();
    // The browser was used, so a recording was expected; its video events are decided in video-events.ts.
    let recorded = false;
    const notify = (n: VideoNotice | null) => {
      if (!n) return;
      if (n.type === "video_failed") return say(`${n.method}: no video could be made`, n);
      say(`${n.method}: the video is ready`, { type: "video", method: n.method, url: `/api/walkthrough/${guide.slug}/${n.file}`, durationMs: n.durationMs, bytes: n.bytes } as WalkthroughEventData);
    };
    const announceLive = (method: string) => {
      if (!browserLive || method === liveMethod || method === PLAYERS.create_by_code) return;
      liveMethod = method;
      announced.add(method);
      say(`${method}: you can watch our agent's browser live`, { type: "live", method, url: liveUrl });
    };
    const cast = (method: string): Caster => {
      const file = videoFile(method);
      const c = new MethodCast(runId, method, path.join(dir, file));
      let live = false;
      return {
        follow: async (page) => {
          // The live view is announced with the agent's first call, under that call's method.
          if (!live) {
            live = true;
            browserLive = true;
          }
          await c.follow(page);
        },
        end: () => {
          finishing.push(
            (async () => {
              if (!live) return void (await c.end());
              // The browser has closed: every method that was live has ended, and its video is being made.
              for (const m of announced.size ? announced : [method]) say(`${m}: making the video`, { type: "live_end", method: m });
              recorded = true;
              const v = await c.end();
              const moved = v && (await fs.rename(v.file, path.join(shots, file)).then(() => true, () => fs.copyFile(v.file, path.join(shots, file)).then(() => true, () => false)));
              // The whole recording is not announced here: it is only the source of each method's clip, and it is
              // deleted after the cutting unless nothing could be cut. Its event, if any, comes after the cutting.
              if (v && moved) videos.push({ method, file, durationMs: v.durationMs, bytes: v.bytes, startedAtMs: v.startedAtMs, frameTimes: v.frameTimes });
            })().catch(() => {}),
          );
        },
      };
    };
    const { walkthrough: run, registration } = await runWalkthrough(guide, dir, {
      cast,
      maxMinutes: leftMinutes - 3,
      onCall: async (call) => {
        for (const f of [call.screenshot, call.after]) if (f) await fs.copyFile(path.join(dir, f), path.join(shots, f)).catch(() => {});
        announceLive(playerOf(call));
        say(callLine(call), { type: "call", player: playerOf(call), call });
      },
    });
    await Promise.all(finishing);
    if (run.failure && run.steps.length === 0 && !run.signUp?.calls.length) {
      emit("warning", `The walkthrough did not finish: ${run.failure}`);
      return null;
    }
    const base = withCurrentRules(run, guide.steps.length);
    // One browser recorded the whole walkthrough. Each method's part of that recording becomes the method's own video,
    // the primary method's included; the recording is kept whole only when the primary method's part cannot be cut.
    const whole = videos.find((v) => v.method === PLAYERS.primary);
    const savedCalls = base.signUp?.calls ?? [];
    // Every time below is on the video's clock: a skipped frame makes the video shorter than the time it covers.
    const allCalls = whole?.frameTimes?.length ? onVideoClock(savedCalls, { startedAtMs: whole.startedAtMs, frameTimes: whole.frameTimes }) : savedCalls;
    const names = [...new Set(allCalls.map((c) => playerOf(c)).filter((m) => m !== PLAYERS.create_by_code))];
    const parts: typeof videos = [];
    const cuts: { method: string; clip: Clip | null }[] = [];
    // Each method's own stretches of the recording (the agent may go back and forth), so a method's calls can be placed in its joined video.
    const stretchesOf = new Map<string, { fromMs: number; toMs: number }[]>();
    if (whole) {
      // The primary method last, because its cut replaces the whole recording the others are cut from.
      for (const method of [...names.filter((m) => m !== PLAYERS.primary), ...(names.includes(PLAYERS.primary) ? [PLAYERS.primary] : [])]) {
        const stretches = methodStretches(
          allCalls.filter((c) => playerOf(c) === method),
          allCalls.filter((c) => playerOf(c) !== method && playerOf(c) !== PLAYERS.create_by_code),
          whole,
        );
        if (!stretches.length) continue;
        const fromMs = 0;
        const toMs = stretches.reduce((n, x) => n + x.toMs - x.fromMs, 0);
        const file = videoFile(method);
        const cut = method === PLAYERS.primary ? `${file}.part.mp4` : file;
        const ok = await cutStretches(path.join(shots, whole.file), path.join(shots, cut), stretches);
        const moved = ok && (cut === file || (await fs.rename(path.join(shots, cut), path.join(shots, file)).then(() => true, () => false)));
        const st = moved ? await fs.stat(path.join(shots, file)).catch(() => null) : null;
        const clip = st ? { file, durationMs: toMs - fromMs, bytes: st.size } : null;
        cuts.push({ method, clip });
        // Each clip is announced as soon as it is cut.
        notify(cutNotice(method, clip));
        if (!clip) continue;
        stretchesOf.set(method, stretches);
        parts.push({ method, ...clip, startedAtMs: whole.startedAtMs });
      }
    }
    // The whole recording is only the source of the cuts. It is kept, under the primary method, only when nothing could be cut
    // from it at all; a sign-up that never acted must not show the other methods under its name. Only then is it
    // announced, after the cutting, so a "video" event never points to a file that was deleted.
    const keptWhole = !!whole && keepWhole({ whole: true, clips: parts.length, signUpActed: names.includes(PLAYERS.primary) });
    for (const n of afterCuts({ recorded, whole: whole ? { file: whole.file, durationMs: whole.durationMs, bytes: whole.bytes } : null, cuts, acted: names })) notify(n);
    const kept = [...parts, ...videos.filter((v) => !parts.some((p) => p.method === v.method) && !(v === whole && !keptWhole))];
    const order = (m: string) => (m === PLAYERS.primary ? 0 : m === PLAYERS.browser ? 2 : 1);
    // A method's calls on its own video's timeline: with several stretches joined, a call's place is inside the joined video.
    const onOwnVideo = (m: string, cs: typeof allCalls) => {
      const st = stretchesOf.get(m);
      if (!st || !whole) return cs;
      const move = (iso: string) => {
        const at = joinedMs(st, Date.parse(iso) - whole.startedAtMs);
        return new Date(whole.startedAtMs + (at ?? st.reduce((n, x) => n + x.toMs - x.fromMs, 0))).toISOString();
      };
      return cs.map((c) => ({ ...c, at: move(c.at), ...(c.startedAt ? { startedAt: move(c.startedAt) } : {}) }));
    };
    const ownCalls = (m: string) => onOwnVideo(m, allCalls.filter((c) => playerOf(c) === m));
    const callsOf = (m: string) => (m === PLAYERS.primary && !parts.some((p) => p.method === PLAYERS.primary) ? allCalls : ownCalls(m));
    const videoOf = (m: string) => {
      const v = kept.find((x) => x.method === m) ?? kept.find((x) => x.method === PLAYERS.primary);
      return v ? { startedAtMs: v.startedAtMs, durationMs: v.durationMs } : null;
    };
    // Each video carries its key moments: where in the video each key screenshot was taken, and the step it proves.
    const saved = kept
      .sort((a, b) => order(a.method) - order(b.method))
      .map(({ startedAtMs, frameTimes: _frames, ...v }) => ({ ...v, moments: videoMoments(callsOf(v.method), { startedAtMs, durationMs: v.durationMs }, guide.steps) }));
    // The real screen under each guide step our agent reached: the primary method's first, then the step check's, then the others'.
    const byMethod = [PLAYERS.primary, PLAYERS.browser, ...names.filter((m) => m !== PLAYERS.primary && m !== PLAYERS.browser)];
    const shotsByStep = byMethod
      .flatMap((m) => stepShots(ownCalls(m), m, videoOf(m)))
      .filter((s, i, all) => all.findIndex((x) => x.step === s.step) === i)
      .sort((a, b) => a.step - b.step);
    // What our agent did, stage by stage in its own words, each matched to a guide step by code or marked as missing from the guide.
    const stages = byMethod.flatMap((m) => stagesOf(ownCalls(m), m, videoOf(m), guide.steps));
    const w = { ...base, ...(saved.length ? { videos: saved } : {}), ...(shotsByStep.length ? { stepShots: shotsByStep } : {}), ...(stages.length ? { stages } : {}) };
    // Keep only this walkthrough's screenshots and videos in the guide's folder, and drop the run folder's copies (they fill the disk).
    const keep = new Set([...[...(w.signUp?.calls ?? []), ...w.calls].flatMap((c) => [c.screenshot, c.after]), ...kept.map((v) => v.file)].filter(Boolean));
    for (const f of await fs.readdir(shots).catch(() => [] as string[])) if (!keep.has(f)) await fs.rm(path.join(shots, f), { force: true }).catch(() => {});
    for (const f of await fs.readdir(dir).catch(() => [] as string[])) if (/\.(jpg|mp4)$/.test(f)) await fs.rm(path.join(dir, f), { force: true }).catch(() => {});
    say(w.stoppedAtStep ? `Walkthrough finished: checked without an account, the guide stopped at step ${w.stoppedAtStep}` : "Walkthrough finished", { type: "done", walkthrough: w });
    return { walkthrough: w, costUsd: run.costUsd ?? 0, registration };
  } catch (e) {
    emit("warning", `The walkthrough failed, so the guide is saved without it: ${String(e)}`);
    return null;
  }
}
