// Run with: npm test. The live view's registry, the video's file names and ffmpeg's settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAYERS, videoFile } from "../guide/walkthrough";
import { MethodCast, ffmpegArgs, joinedMs, liveOf, methodStretches, onVideoClock, videoMsAt } from "./live-cast";

test("each method's video has a fixed, safe file name", () => {
  assert.equal(videoFile(PLAYERS.primary), "video-primary.mp4");
  assert.equal(videoFile(PLAYERS.browser), "video-browser.mp4");
  assert.match(videoFile("Sandbox page / v2"), /^video-[a-z0-9]{1,30}\.mp4$/);
});

test("ffmpeg reads JPEG frames and writes one fixed-size H.264 mp4", () => {
  const a = ffmpegArgs("out.mp4");
  assert.equal(a.at(-1), "out.mp4");
  assert.ok(a.includes("image2pipe") && a.includes("libx264") && a.includes("+faststart"));
  assert.ok(a.some((x) => x.includes("pad=960:646")));
});

test("a run is live from its cast until the cast ends, and a cast with no frames makes no video", async () => {
  assert.equal(liveOf("no-such-run"), null);
  const c = new MethodCast("live-test-run", PLAYERS.primary, null);
  assert.equal(liveOf("live-test-run")?.method, PLAYERS.primary);
  assert.equal(await c.end(), null);
  assert.equal(liveOf("live-test-run"), null);
});

test("a clock time lands on the frame written at or before it, also when frames were skipped", () => {
  // Frames at 0, 250, 500 ms, then ffmpeg fell behind: the next frame was only written at 2000 ms.
  const frames = [1000, 1250, 1500, 3000, 3250];
  assert.equal(videoMsAt(frames, 900), 0);
  assert.equal(videoMsAt(frames, 1250), 250);
  assert.equal(videoMsAt(frames, 2900), 500, "a moment inside the gap is the last frame before it, not 1900 ms in");
  assert.equal(videoMsAt(frames, 3100), 750, "after the gap the video is 1250 ms behind the clock");
  assert.equal(videoMsAt([], 5000), 0);
});

test("a method's video is its own stretches of the recording, joined, and needs a screenshot", () => {
  const t = (s: number) => new Date(Date.UTC(2026, 11, 12, 12, 0, s)).toISOString();
  const video = { startedAtMs: Date.parse(t(0)), durationMs: 120_000, frameTimes: Array.from({ length: 480 }, (_, i) => Date.parse(t(0)) + i * 250) };
  type C = { at: string; startedAt: string; screenshot?: string };
  // The step check, then sign-up, then the step check again: the step check has two stretches.
  const steps: C[] = [{ at: t(10), startedAt: t(8), screenshot: "a.jpg" }, { at: t(20), startedAt: t(18), screenshot: "b.jpg" }, { at: t(80), startedAt: t(78), screenshot: "e.jpg" }, { at: t(90), startedAt: t(88), screenshot: "f.jpg" }];
  const signUp: C[] = [{ at: t(30), startedAt: t(21), screenshot: "c.jpg" }, { at: t(60), startedAt: t(58), screenshot: "d.jpg" }];
  assert.deepEqual(methodStretches(steps, signUp, video), [{ fromMs: 10_000, toMs: 21_000 }, { fromMs: 80_000, toMs: 92_000 }], "the sign-up's footage is left out");
  assert.deepEqual(methodStretches(signUp, steps, video), [{ fromMs: 30_000, toMs: 62_000 }]);
  assert.deepEqual(methodStretches([{ at: t(40), startedAt: t(39) }], steps, video), [], "no screenshot: the method never used the browser");
  // A moment in the second stretch lands after the first stretch's 11 s.
  assert.equal(joinedMs([{ fromMs: 10_000, toMs: 21_000 }, { fromMs: 80_000, toMs: 92_000 }], 90_000), 21_000);
  assert.equal(joinedMs([{ fromMs: 10_000, toMs: 21_000 }], 50_000), null, "outside every stretch");
  // On the video's clock: with frames skipped, the times move with the frames.
  const skipped = { ...video, frameTimes: video.frameTimes.filter((f) => f < Date.parse(t(20)) || f >= Date.parse(t(30))) };
  assert.equal(Date.parse(onVideoClock(steps, skipped)[2].at) - skipped.startedAtMs, 70_000, "80 s on the clock is 70 s into a video that lost 10 s of frames");
});
