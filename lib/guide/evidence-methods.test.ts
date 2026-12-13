// Run with: npm test. The method blocks of "What our agent saw" on the evidence page, from small inline walkthroughs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockNumber, methodBlocks, videoMoments } from "./evidence-methods";
import type { LoggedCall, SignUp, Walkthrough } from "./walkthrough";

const call = (id: string, tool: string, extra: Partial<LoggedCall> & { key?: string } = {}): LoggedCall =>
  ({ id, at: `2026-12-12T10:00:${id.replace(/\D/g, "").padStart(2, "0")}Z`, tool, input: {}, output: "", ...extra }) as LoggedCall;

const signUp = (calls: LoggedCall[]): SignUp => ({
  startUrl: "https://example.com/signup",
  outcome: "account_created",
  stop: null,
  summary: null,
  emailsReceived: 1,
  emailLinksOpened: 1,
  finalUrl: "https://example.com/home",
  costUsd: null,
  failure: null,
  calls,
});

const byCodeOutput = JSON.stringify({ endpoint: "https://example.com/oauth/register", status: 201, result: "allowed", redirectUri: "https://backend.composio.dev/api/v1/auth-apps/add", reason: null });

function walk(extra: Omit<Partial<Walkthrough>, "videos"> & { videos?: unknown } = {}): Walkthrough {
  return {
    slug: "example",
    provider: "Example",
    startedAt: "2026-12-12T10:00:00Z",
    durationMs: 60_000,
    model: "test",
    costUsd: null,
    failure: null,
    summary: null,
    steps: [],
    tries: [],
    stoppedAtStep: null,
    problems: [],
    // Calls of an agent-named method first, so the order cannot come from call order alone.
    calls: [
      call("t1", "look_at_page", { method: "Docs page", screenshot: "t1.jpg", input: { url: "https://example.com/docs" } }),
      call("t2", "create_by_code_result", { output: byCodeOutput }),
      call("t3", "look_at_page", { screenshot: "t3.jpg", input: { url: "https://example.com/apps" }, key: "Stopped at sign-in" }),
      call("t4", "look_at_page", { screenshot: "t4.jpg", input: { url: "https://example.com/more" } }),
    ],
    signUp: signUp([
      call("s1", "go_to", { screenshot: "s1.jpg", output: "Opened the page" }),
      call("s2", "click", { screenshot: "s2.jpg", after: "s2-after.jpg", output: "Clicked\nMessages on the page: Check your email", key: "Account form sent" }),
      call("s3", "type", { screenshot: "s3.jpg", output: "Typed" }),
      call("s4", "open_email_link", { screenshot: "s4.jpg", output: "Opened the link", key: "Email verified" }),
    ]),
    ...extra,
  } as Walkthrough;
}

const guide = (w: Walkthrough | undefined) => ({ steps: [], registration: { result: "allowed", mcpOnly: false } as never, walkthrough: w });

test("blocks come in the run page's order (the order the agent took the methods), numbered from firstN, one number per block", () => {
  const blocks = methodBlocks(guide(walk()), 12);
  assert.deepEqual(blocks.map((b) => [b.index, b.name, b.n]), [[1, "Sign up", 12], [2, "Docs page", 13], [3, "Create by code", 14], [4, "Browser", 15]]);
  assert.equal(blockNumber(blocks, "Create by code"), 14);
  assert.equal(blockNumber(blocks, "Nope"), null);
  assert.deepEqual(methodBlocks(guide(undefined), 12), []);
});

test("each block carries its method's chip from methodStatuses, and create by code its request and answer", () => {
  const blocks = methodBlocks(guide(walk()), 1);
  assert.deepEqual(blocks[0].status, { name: "Sign up", status: "worked", label: "Account created" });
  assert.equal(blocks[2].status?.name, "Create by code");
  assert.equal(blocks[2].code.length, 1);
  assert.ok(blocks[2].code[0].startsWith("POST https://example.com/oauth/register"));
  assert.ok(blocks[2].code[0].includes('client_id: "(hidden)"'));
  assert.equal(blocks[2].video, null);
  assert.deepEqual(blocks[0].code, []);
});

test("only video files that pass the file rule are used, and only for their own method", () => {
  const videos = [
    { method: "Sign up", file: "video-sign-up.mp4", durationMs: 30_000, bytes: 1000 },
    { method: "Browser", file: "../secret.mp4", durationMs: 1000, bytes: 10 },
    { method: "Create by code", file: "video-code.mp4" },
    "junk",
    null,
  ];
  const blocks = methodBlocks(guide(walk({ videos })), 1);
  const by = (n: string) => blocks.find((b) => b.name === n)!;
  assert.deepEqual(by("Sign up").video, { file: "video-sign-up.mp4", durationMs: 30_000 });
  assert.equal(by("Browser").video, null, "a bad file name is dropped");
  assert.equal(by("Create by code").video, null, "create by code never has a video");
  assert.equal(by("Docs page").video, null, "an agent-named method does not borrow the Browser video");
  // No videos at all (older guides): no block has one.
  assert.ok(methodBlocks(guide(walk()), 1).every((b) => b.video === null));
});

test("key moments: only calls with a key, the after picture when there is one, a note for sign-up calls", () => {
  const blocks = methodBlocks(guide(walk()), 1);
  const su = blocks[0];
  assert.deepEqual(
    su.moments.map((m) => [m.id, m.shot, m.key, m.note]),
    [
      ["s2", "s2-after.jpg", "Account form sent", "The page says: Check your email"],
      ["s4", "s4.jpg", "Email verified", ""],
    ],
  );
  assert.deepEqual(blocks[3].moments.map((m) => [m.id, m.shot, m.key, m.note]), [["t3", "t3.jpg", "Stopped at sign-in", ""]]);
  assert.deepEqual(blocks[2].moments, [], "no key moments: no row");
  assert.deepEqual(blocks[1].moments, []);
});

test("a key moment gets its place in its method's video from the video's moments, read with care", () => {
  const videos = [
    { method: "Sign up", file: "video-sign-up.mp4", durationMs: 30_000, moments: [{ callId: "s2", key: "Account form sent", atMs: 4200, step: 2 }, { callId: "s4", atMs: "late" }, null] },
    { method: "Browser", file: "video-browser.mp4", moments: "junk" },
  ];
  const blocks = methodBlocks(guide(walk({ videos })), 1);
  assert.deepEqual(blocks[0].moments.map((m) => [m.id, m.atMs]), [["s2", 4200], ["s4", null]]);
  assert.deepEqual(blocks[3].moments.map((m) => [m.id, m.atMs]), [["t3", null]]);
  assert.equal(videoMoments(undefined, "Sign up").size, 0);
  assert.equal(videoMoments(videos, "Browser").size, 0);
});
