// Run with: npm test. Which video events the walkthrough sends, and when (Goibibo, 13 December 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAYERS } from "../guide/walkthrough";
import { afterCuts, cutNotice, videoNotices } from "./video-events";

const whole = { file: "video-signup.mp4", durationMs: 60_000, bytes: 900 };
const clip = (file: string) => ({ file, durationMs: 10_000, bytes: 100 });
const API = "Legacy search API and booking contact";

test("Sign up never acted (Goibibo): only the other method's clip is announced, never the whole recording", () => {
  const events = videoNotices({ recorded: true, whole, cuts: [{ method: API, clip: clip("video-legacy.mp4") }], acted: [API] });
  assert.deepEqual(events, [{ type: "video", method: API, ...clip("video-legacy.mp4") }]);
  assert.ok(!events.some((e) => e.method === PLAYERS.primary));
});

test("a normal run: each method's clip is announced once it is cut, Sign up's included, and the whole recording is not", () => {
  const cuts = [
    { method: PLAYERS.browser, clip: clip("video-browser.mp4") },
    { method: API, clip: clip("video-legacy.mp4") },
    { method: PLAYERS.primary, clip: clip("video-signup.mp4") },
  ];
  const events = videoNotices({ recorded: true, whole, cuts, acted: [PLAYERS.primary, PLAYERS.browser, API] });
  assert.deepEqual(events.map((e) => [e.type, e.method]), [["video", PLAYERS.browser], ["video", API], ["video", PLAYERS.primary]]);
  // The Sign up event is its own clip, not the whole recording.
  assert.equal((events[2] as { durationMs: number }).durationMs, 10_000);
  // Each cut's event comes from that cut alone, so the stage can send it as soon as the cut is made.
  assert.deepEqual(cutNotice(API, clip("video-legacy.mp4")), events[1]);
});

test("Sign up's own cut fails while others work: Sign up is told there is no video, the whole recording is deleted", () => {
  const events = videoNotices({ recorded: true, whole, cuts: [{ method: API, clip: clip("video-legacy.mp4") }, { method: PLAYERS.primary, clip: null }], acted: [PLAYERS.primary, API] });
  assert.deepEqual(events.map((e) => [e.type, e.method]), [["video", API], ["video_failed", PLAYERS.primary]]);
});

test("cutting fails completely: the whole recording is announced as Sign up's video, after the cutting", () => {
  const cuts = [{ method: API, clip: null }, { method: PLAYERS.primary, clip: null }];
  const events = videoNotices({ recorded: true, whole, cuts, acted: [PLAYERS.primary, API] });
  assert.deepEqual(events, [{ type: "video_failed", method: API }, { type: "video", method: PLAYERS.primary, ...whole }]);
  // The whole recording's event is never sent before the cuts are done.
  assert.equal(cuts.flatMap((c) => cutNotice(c.method, c.clip) ?? []).some((e) => e.type === "video"), false);
});

test("cutting fails completely and Sign up never acted: nothing points to the deleted recording", () => {
  const events = videoNotices({ recorded: true, whole, cuts: [{ method: API, clip: null }], acted: [API] });
  assert.deepEqual(events, [{ type: "video_failed", method: API }]);
});

test("no recording could be made: every method that acted is told there is no video; no browser, no events", () => {
  assert.deepEqual(afterCuts({ recorded: true, whole: null, cuts: [], acted: [PLAYERS.primary, API] }), [
    { type: "video_failed", method: PLAYERS.primary },
    { type: "video_failed", method: API },
  ]);
  assert.deepEqual(afterCuts({ recorded: false, whole: null, cuts: [], acted: [API] }), []);
});
