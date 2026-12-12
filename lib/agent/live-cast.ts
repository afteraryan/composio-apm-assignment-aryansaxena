/**
 * The live view and the video of one walkthrough method (Aryan, 12 December 2026): Chrome's screencast of the page the
 * agent is on feeds both. The page's own blur of private values (lib/agent/private-blur.ts) is already in every frame.
 *
 * Live: the newest frame of each run is kept in a registry on globalThis (Next.js route bundles share it), and
 * /api/walkthrough-live/<runId> streams it to the run page as MJPEG.
 * Video: a timer writes the newest frame to ffmpeg several times a second, so the video plays at real speed; when the
 * method ends, ffmpeg finishes a small mp4. Without ffmpeg there is no video, and the live view still works.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { CDPSession, Page } from "playwright-core";

/** Frames a second, for the video and at most for each live viewer. */
export const FPS = 4;
/** Frame size: pages are 1280 wide; 960 keeps text readable and files small. */
const WIDTH = 960;
const HEIGHT = 646;
/** A video never gets longer than this; later frames are only live. */
const MAX_VIDEO_MS = 20 * 60_000;

type Live = { method: string; frame: Buffer | null; ended: boolean; listeners: Set<() => void> };
const g = globalThis as unknown as { __walkthroughLive?: Map<string, Live> };
const registry = (g.__walkthroughLive ??= new Map());

/** The live state of a run: its newest frame and a way to hear new ones. Null when no method of the run is live. */
export function liveOf(runId: string): Live | null {
  const l = registry.get(runId);
  return l && !l.ended ? l : null;
}

/**
 * startedAtMs: the clock time of the video's first frame. frameTimes: the clock time of every frame written, in order.
 * A frame is skipped when ffmpeg falls behind, so the video can be shorter than the time it covers: a call's moment in
 * the video comes from frameTimes (videoMsAt), never from its clock time minus startedAtMs.
 */
export type VideoResult = { file: string; durationMs: number; bytes: number; startedAtMs: number; frameTimes: number[] };

/** Where a clock time falls in a video: the time of the last frame written at or before it. Pure. */
export function videoMsAt(frameTimes: number[], clockMs: number, fps = FPS): number {
  let lo = 0;
  let hi = frameTimes.length - 1;
  if (hi < 0 || clockMs < frameTimes[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frameTimes[mid] <= clockMs) lo = mid;
    else hi = mid - 1;
  }
  return Math.round((lo * 1000) / fps);
}

/** The arguments for ffmpeg: JPEG frames in, a small H.264 mp4 out, every frame fitted into one size. */
export function ffmpegArgs(out: string): string[] {
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-vf", `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=white`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    out,
  ];
}

/** Cut the part from fromMs to toMs out of a method's video into its own mp4 (for another way the agent tried). True when it worked. */
export function cutVideo(src: string, dst: string, fromMs: number, toMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", (fromMs / 1000).toFixed(2), "-to", (toMs / 1000).toFixed(2), "-i", src, "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", dst]);
      p.on("error", () => resolve(false));
      p.stderr.resume();
      const t = setTimeout(() => p.kill(), 120_000);
      p.on("close", (code) => {
        clearTimeout(t);
        resolve(code === 0);
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * One method's screencast. follow(page) moves it to the page the agent is on now; end() stops it and returns the
 * finished video, or null when there is none.
 */
export class MethodCast {
  private session: CDPSession | null = null;
  private frame: Buffer | null = null;
  private frameTimes: number[] = [];
  private ffmpeg: ChildProcessWithoutNullStreams | null = null;
  private ffmpegFailed = false;
  private timer: NodeJS.Timeout | null = null;
  private started = 0;
  private written = 0;
  private blocked = false;
  private live: Live;

  constructor(private runId: string, readonly method: string, private videoPath: string | null) {
    this.live = { method, frame: null, ended: false, listeners: new Set() };
    registry.set(runId, this.live);
  }

  async follow(page: Page): Promise<void> {
    const old = this.session;
    this.session = null;
    await old?.detach().catch(() => {});
    if (this.live.ended || page.isClosed()) return;
    try {
      const s = await page.context().newCDPSession(page);
      this.session = s;
      s.on("Page.screencastFrame", (f: { data: string; sessionId: number }) => {
        void s.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
        if (this.session !== s || this.live.ended) return;
        this.onFrame(Buffer.from(f.data, "base64"));
      });
      await s.send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: WIDTH, maxHeight: 900, everyNthFrame: 1 });
    } catch {
      // A page that closed or a browser without screencast: the cast keeps its last frame.
    }
  }

  private onFrame(b: Buffer) {
    this.frame = b;
    this.live.frame = b;
    for (const l of this.live.listeners) l();
    if (!this.timer && this.videoPath) this.startVideo();
  }

  private startVideo() {
    this.started = Date.now();
    try {
      const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ffmpegArgs(this.videoPath!), { stdio: "pipe" });
      p.on("error", () => (this.ffmpegFailed = true));
      p.stdin.on("error", () => (this.ffmpegFailed = true));
      p.stdin.on("drain", () => (this.blocked = false));
      p.stderr.resume();
      this.ffmpeg = p;
    } catch {
      this.ffmpegFailed = true;
      return;
    }
    this.timer = setInterval(() => {
      if (!this.ffmpeg || this.ffmpegFailed || !this.frame || Date.now() - this.started > MAX_VIDEO_MS) return;
      // When ffmpeg is behind, a frame is skipped rather than kept in memory.
      if (this.blocked) return;
      this.written++;
      this.frameTimes.push(Date.now());
      if (!this.ffmpeg.stdin.write(this.frame)) this.blocked = true;
    }, 1000 / FPS);
  }

  /** Stop the cast. The live view ends at once; the video is finished afterwards. */
  async end(): Promise<VideoResult | null> {
    if (this.live.ended) return null;
    this.live.ended = true;
    for (const l of this.live.listeners) l();
    if (registry.get(this.runId) === this.live) registry.delete(this.runId);
    if (this.timer) clearInterval(this.timer);
    const s = this.session;
    this.session = null;
    await s?.send("Page.stopScreencast").catch(() => {});
    await s?.detach().catch(() => {});
    const p = this.ffmpeg;
    if (!p || this.ffmpegFailed || this.written === 0 || !this.videoPath) {
      p?.kill();
      return null;
    }
    const code = await new Promise<number | null>((resolve) => {
      const t = setTimeout(() => {
        p.kill();
        resolve(null);
      }, 120_000);
      p.on("close", (c) => {
        clearTimeout(t);
        resolve(c);
      });
      p.stdin.end();
    });
    if (code !== 0) return null;
    const st = await fs.stat(this.videoPath).catch(() => null);
    if (!st || st.size === 0) return null;
    return { file: this.videoPath, durationMs: Math.round((this.written * 1000) / FPS), bytes: st.size, startedAtMs: this.started, frameTimes: this.frameTimes };
  }
}

type TimedCall = { at: string; startedAt?: string };

/** Calls with their times moved onto the video's clock (startedAtMs plus the moment in the video), so cuts and key moments land on the right frame. Pure. */
export function onVideoClock<C extends TimedCall>(calls: C[], v: { startedAtMs: number; frameTimes: number[] }): C[] {
  const move = (iso: string) => new Date(v.startedAtMs + videoMsAt(v.frameTimes, Date.parse(iso))).toISOString();
  return calls.map((c) => ({ ...c, at: move(c.at), ...(c.startedAt ? { startedAt: move(c.startedAt) } : {}) }));
}

/**
 * The stretches of the whole recording that belong to one method, in ms of the video, or [] when it has none. A
 * stretch is a run of the method's calls with no other method's call between them: it starts at its first call (its
 * first page settled) and ends 2 seconds after its last, never past the next call of another method. The agent can
 * go back and forth between methods, so a method may have several stretches; its video is them joined. A method none
 * of whose calls has a screenshot never used the browser: it gets no video. Pure; pass calls on the video's clock
 * (onVideoClock). `others` are the other methods' calls that use the browser.
 */
export function methodStretches<C extends TimedCall & { screenshot?: string }>(mine: C[], others: C[], v: { startedAtMs: number; durationMs: number }): { fromMs: number; toMs: number }[] {
  if (!mine.some((c) => c.screenshot)) return [];
  const own = mine.map((c) => ({ t: Date.parse(c.at), mine: true, start: Date.parse(c.startedAt ?? c.at) }));
  const rest = others.map((c) => ({ t: Date.parse(c.at), mine: false, start: Date.parse(c.startedAt ?? c.at) }));
  const all = [...own, ...rest].sort((a, b) => a.t - b.t);
  const end = v.startedAtMs + v.durationMs;
  const out: { fromMs: number; toMs: number }[] = [];
  for (let i = 0; i < all.length; i++) {
    if (!all[i].mine) continue;
    let j = i;
    while (j + 1 < all.length && all[j + 1].mine) j++;
    const next = all[j + 1];
    const stop = Math.min(all[j].t + 2_000, next ? Math.max(all[j].t, next.start) : Infinity, end);
    const fromMs = Math.max(0, all[i].t - v.startedAtMs);
    const toMs = stop - v.startedAtMs;
    if (toMs - fromMs >= 500) out.push({ fromMs, toMs });
    i = j;
  }
  return out.reduce((n, s) => n + s.toMs - s.fromMs, 0) >= 1_000 ? out : [];
}

/** Where a moment of the whole recording falls in a method's joined video, or null when it is outside its stretches. Pure. */
export function joinedMs(stretches: { fromMs: number; toMs: number }[], wholeMs: number): number | null {
  let before = 0;
  for (const s of stretches) {
    if (wholeMs < s.fromMs) return before;
    if (wholeMs <= s.toMs) return before + (wholeMs - s.fromMs);
    before += s.toMs - s.fromMs;
  }
  return null;
}

/** Cut the stretches out of a video and join them into one file. Never throws. */
export async function cutStretches(src: string, dst: string, stretches: { fromMs: number; toMs: number }[]): Promise<boolean> {
  if (stretches.length === 1) return cutVideo(src, dst, stretches[0].fromMs, stretches[0].toMs);
  const pieces: string[] = [];
  try {
    for (const [i, s] of stretches.entries()) {
      const piece = `${dst}.${i}.mp4`;
      if (!(await cutVideo(src, piece, s.fromMs, s.toMs))) return false;
      pieces.push(piece);
    }
    const list = `${dst}.txt`;
    await fs.writeFile(list, pieces.map((p) => `file '${path.resolve(p).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"));
    pieces.push(list);
    return await new Promise<boolean>((resolve) => {
      const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", dst]);
      p.on("error", () => resolve(false));
      p.stderr.resume();
      const t = setTimeout(() => p.kill(), 120_000);
      p.on("close", (code) => {
        clearTimeout(t);
        resolve(code === 0);
      });
    });
  } catch {
    return false;
  } finally {
    for (const f of pieces) await fs.rm(f, { force: true }).catch(() => {});
  }
}
