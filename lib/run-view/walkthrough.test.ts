// Run with: npm test. The walkthrough row of the run page, from synthetic "call" then "done" events built from the
// Airtable guide's real walkthrough, and from the same walkthrough saved on the guide (an old run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Guide, RunEvent } from "../guide/schema";
import { methodStatuses, playerOf, type WalkthroughEventData } from "../guide/walkthrough";
import { EMPTY_WALK, deriveWalkView, doneWalkthrough, posGo, posOnFrames, reduceWalk, startPos, walkView, withWalkPhase } from "./walkthrough";
import { deriveRunModel } from "./model";

const guide = JSON.parse(readFileSync("lib/guide/fixtures/airtable.json", "utf8")) as Guide;
const w = guide.walkthrough!;
const steps = guide.steps;
// Each method's status has one source: methodStatuses(guide), passed in by the page.
const statuses = methodStatuses(guide);

// One call event per call, in the order they were made, then the done event.
const t0 = Date.parse(w.startedAt);
const ev = (seq: number, at: string, data: WalkthroughEventData, message: string): RunEvent => ({ seq, at, elapsedMs: 100_000 + (Date.parse(at) - t0), kind: "walkthrough", agent: "walkthrough", message, data: data as unknown as Record<string, unknown> });
const callEvents = w.calls.map((c, i) => ev(i + 1, c.at, { type: "call", player: playerOf(c), call: c }, `Opened ${String(c.input.url ?? "")}`));
const doneEvent = ev(w.calls.length + 1, new Date(t0 + w.durationMs).toISOString(), { type: "done", walkthrough: w }, "Walkthrough finished");

test("no walkthrough events and nothing saved: no row", () => {
  assert.equal(deriveWalkView([]), null);
  const run = JSON.parse(readFileSync("lib/run-view/fixtures/airtable-run.json", "utf8")) as { events: RunEvent[] };
  assert.equal(deriveWalkView(run.events), null);
  const phases = deriveRunModel(run.events).phases;
  assert.equal(withWalkPhase(phases, null), phases);
});

test("call events make one player per method, ordered by first call, frames in time order", () => {
  const first = deriveWalkView(callEvents.slice(0, 1))!;
  assert.equal(first.state, "live");
  // A card appears when its method starts (13 December 2026: no fixed cards for methods not started).
  assert.deepEqual(first.players.map((p) => [p.id, p.frames.length, p.phase]), [["Create by code", 1, "working"]]);
  // The create-by-code frame has no label, no tag and no caption: the method's title says what it is, its status chip how it went.
  assert.equal(first.players[0].frames[0].label, "");
  assert.equal(first.players[0].frames[0].tag, "");
  assert.equal(first.players[0].frames[0].action, "");
  // The status line names the method, then what the agent did.
  assert.equal(first.agent.activity.phrase, "Method 1, Create by code: asked the provider to create an app: app created");

  const v = deriveWalkView([...callEvents].reverse())!;
  // In the order the agent took them, whatever order the events came in.
  assert.deepEqual(v.players.map((p) => p.id), ["Create by code", "Browser"]);
  assert.deepEqual(v.players[1].frames.map((f) => f.id), ["t2", "t3", "t4", "t5", "t6"]);
  assert.deepEqual(v.players[1].frames.map((f) => f.n), [1, 2, 3, 4, 5]);
  // Before done: address as the label, code's verdict as the tag, the event's own line as the text.
  const t2 = v.players[1].frames[0];
  assert.equal(t2.label, "airtable.com/create/oauth");
  assert.equal(t2.tag, "sign-in page");
  assert.equal(t2.text, "Opened https://airtable.com/create/oauth");
  assert.equal(t2.shot, "t2.jpg");
  // A call without a screenshot shows what came back, with client IDs hidden.
  const t5 = v.players[1].frames[3];
  assert.equal(t5.shot, null);
  assert.ok(t5.output && t5.output.includes("registration_endpoint"));
  assert.equal(v.agent.counts, "5 pages");
  assert.equal(v.agent.activity.phrase, "Method 2, Browser: opened docs.composio.dev/toolkits/airtable");
});

test("a live player follows the newest frame unless the viewer went back", () => {
  let pos = startPos(0, true);
  assert.deepEqual(pos, { index: 0, follow: true });
  const browserCount = (n: number) => deriveWalkView(callEvents.slice(0, n))!.players.find((p) => p.id === "Browser")?.frames.length ?? 0;
  pos = posOnFrames(pos, browserCount(2));
  pos = posOnFrames(pos, browserCount(3));
  assert.deepEqual(pos, { index: 1, follow: true });
  // The viewer goes back to the first frame: new frames no longer move it.
  pos = posGo(0, browserCount(3), browserCount(3) + 1, true);
  assert.deepEqual(pos, { index: 0, follow: false });
  pos = posOnFrames(pos, browserCount(4));
  assert.deepEqual(pos, { index: 0, follow: false });
  // Going to the newest frame (or the waiting placeholder after it) follows again.
  pos = posGo(99, browserCount(4), browserCount(4) + 1, true);
  assert.deepEqual(pos, { index: 3, follow: true });
  pos = posOnFrames(pos, browserCount(6));
  assert.deepEqual(pos, { index: 4, follow: true });
  // A finished player opens on its first frame and never follows.
  assert.deepEqual(startPos(5, false), { index: 0, follow: false });
  assert.deepEqual(posGo(4, 5, 5, false), { index: 4, follow: false });
});

test("the done event attaches each frame to its line, with the evidence page's tags", () => {
  // The count comes from agentVerifiedSteps(guide), passed in by the page: Airtable's create-app step.
  const v = deriveWalkView([...callEvents, doneEvent], { steps, verifiedCount: 1 })!;
  assert.equal(v.state, "done");
  assert.equal(v.attached, true);
  const all = Object.fromEntries(v.players.flatMap((p) => p.frames).map((f) => [f.id, f]));
  assert.equal(all.t1.label, "");
  assert.equal(all.t1.tag, "");
  assert.equal(all.t2.label, "Step 1: Register the OAuth integration");
  assert.equal(all.t2.tag, "stopped: sign-in page");
  assert.deepEqual(all.t2.also, ["Step 2: Select permission scopes", "Step 3: Generate and store the client secret"]);
  // A try is labelled by its page's short address, without the query.
  assert.equal(all.t3.label, "airtable.com/oauth2/v1/authorize");
  assert.equal(all.t4.label, `Step 4: ${steps[3].title}`);
  assert.equal(all.t4.tag, "opened");
  assert.equal(all.t5.label, "airtable.com/.well-known/oauth-authorization-server");
  // Frames only carry neutral tags, never "agent verified" or "app created".
  assert.ok(Object.values(all).every((f) => f.tag !== "agent verified" && f.tag !== "app created"));
  assert.equal(all.t6.label, "docs.composio.dev/toolkits/airtable");
  assert.equal(all.t4.text, w.steps[3].whatHappened);
  // The frames keep the seq of the event that brought them.
  assert.equal(all.t4.seq, 4);
  assert.equal(v.agent.activity.phrase, "2 methods tried, 1 step done by our agent");
  assert.equal(v.end, doneEvent.elapsedMs / 1000);
});

test("without the guide's steps, the report's own step titles are used", () => {
  const v = deriveWalkView([...callEvents, doneEvent])!;
  const t4 = v.players[1].frames.find((f) => f.id === "t4")!;
  assert.equal(t4.label, "Step 4: Implement the PKCE flow and token rotation");
  assert.equal(t4.tag, "opened");
});

test("an old run with no walkthrough events shows the guide's saved walkthrough, finished", () => {
  const run = JSON.parse(readFileSync("lib/run-view/fixtures/airtable-run.json", "utf8")) as { events: RunEvent[] };
  const v = deriveWalkView(run.events, { saved: w, steps })!;
  assert.equal(v.source, "saved");
  assert.equal(v.state, "done");
  assert.equal(v.agent.seq, 0);
  assert.deepEqual(v.players.map((p) => [p.id, p.frames.length]), [["Create by code", 1], ["Browser", 5]]);
  const phases = withWalkPhase(deriveRunModel(run.events).phases, v);
  assert.deepEqual(phases.map((p) => p.id), ["composio", "search", "write", "check", "walkthrough", "ready"]);
  assert.equal(phases[4].state, "done");
  assert.equal(phases[5].state, "done");
});

test("while the walkthrough runs, Ready waits; a run that ended before it finished shows it stopped", () => {
  const run = JSON.parse(readFileSync("lib/run-view/fixtures/airtable-run.json", "utf8")) as { events: RunEvent[] };
  const live = deriveWalkView(callEvents.slice(0, 3))!;
  const phases = withWalkPhase(deriveRunModel(run.events).phases, live);
  assert.equal(phases.find((p) => p.id === "walkthrough")!.state, "active");
  assert.equal(phases.find((p) => p.id === "ready")!.state, "future");
  const stopped = deriveWalkView(callEvents.slice(0, 3), { runEnded: "error" })!;
  assert.equal(stopped.state, "failed");
  assert.equal(stopped.agent.state, "failed");
});

test("the reducer ignores other events and replaces a call sent twice", () => {
  let s = reduceWalk(EMPTY_WALK, { seq: 1, at: w.startedAt, elapsedMs: 0, kind: "status", message: "x" });
  assert.equal(s, EMPTY_WALK);
  s = reduceWalk(s, callEvents[1]);
  s = reduceWalk(s, { ...callEvents[1], seq: 9 });
  assert.equal(s.calls.length, 1);
  assert.equal(walkView(s)!.players.find((p) => p.frames.length)!.frames[0].seq, 9);
});

test("a run that will have a walkthrough shows the row waiting from the start, like the writer and checker", () => {
  const v = deriveWalkView([], { expected: true })!;
  assert.equal(v.state, "wait");
  assert.equal(v.agent.state, "wait");
  assert.equal(v.agent.activity.phrase, "Waiting for the checker");
  assert.equal(v.players.length, 0);
  const run = JSON.parse(readFileSync("lib/run-view/fixtures/airtable-run.json", "utf8")) as { events: RunEvent[] };
  const phase = withWalkPhase(deriveRunModel(run.events).phases, v).find((p) => p.id === "walkthrough")!;
  assert.equal(phase.state, "future");
  assert.equal(phase.start, null);
  // A run that ended with an error before the walkthrough: stopped. One that ended done without it: no row.
  assert.equal(deriveWalkView([], { expected: true, runEnded: "error" })!.agent.state, "failed");
  assert.equal(deriveWalkView([], { expected: true, runEnded: "done" }), null);
  // Its first call replaces the waiting row.
  assert.equal(deriveWalkView(callEvents.slice(0, 1), { expected: true })!.state, "live");
});

test("each method's chip comes from methodStatuses, only once the walkthrough is done", () => {
  // Airtable: the provider created an app by code; the browser stopped at the sign-in page of step 1.
  assert.deepEqual(statuses.map((x) => [x.name, x.status, x.label]), [
    ["Create by code", "worked", "App created"],
    ["Browser", "blocked", "Blocked: sign-in at step 1"],
  ]);
  // Live, before done: no chip, even with the statuses known.
  assert.ok(deriveWalkView(callEvents, { steps, statuses })!.players.every((p) => p.status === null));
  // Done live: each method takes its own chip, and a "worked" chip pops on the done event.
  const live = deriveWalkView([...callEvents, doneEvent], { steps, statuses })!;
  assert.deepEqual(live.players.map((p) => [p.id, p.status?.status, p.status?.label]), [
    ["Create by code", "worked", "App created"],
    ["Browser", "blocked", "Blocked: sign-in at step 1"],
  ]);
  assert.deepEqual(live.players.map((p) => p.popSeq), [doneEvent.seq, null]);
  // Done, but the page does not know the statuses yet: no chip.
  assert.ok(deriveWalkView([...callEvents, doneEvent], { steps })!.players.every((p) => p.status === null));
  // The saved Airtable run (an old run with no walkthrough events): the same chips, which never pop.
  const run = JSON.parse(readFileSync("lib/run-view/fixtures/airtable-run.json", "utf8")) as { events: RunEvent[] };
  const saved = deriveWalkView(run.events, { saved: w, steps, statuses })!;
  assert.deepEqual(saved.players.map((p) => [p.id, p.status?.label]), [
    ["Create by code", "App created"],
    ["Browser", "Blocked: sign-in at step 1"],
  ]);
  assert.deepEqual(saved.players.map((p) => p.popSeq), [0, null]);
  // The page computes the statuses with the done event's walkthrough.
  assert.equal(doneWalkthrough(callEvents), null);
  assert.equal(doneWalkthrough([...callEvents, doneEvent]), w);
});

test("a blocked or neutral method shows its chip; a method not in the list shows none", () => {
  const given = [
    { name: "Create by code", status: "blocked" as const, label: "Blocked: refused" },
    { name: "Browser", status: "neutral" as const, label: "Checked 5 pages" },
  ];
  const v = deriveWalkView([], { saved: w, steps, statuses: given })!;
  assert.deepEqual(v.players.map((p) => [p.id, p.status?.status, p.status?.label]), [
    ["Create by code", "blocked", "Blocked: refused"],
    ["Browser", "neutral", "Checked 5 pages"],
  ]);
  assert.ok(v.players.every((p) => p.popSeq === null));
  const some = deriveWalkView([], { saved: w, steps, statuses: [{ name: "Create by code", status: "neutral", label: "Not offered" }] })!;
  assert.deepEqual(some.players.map((p) => p.status?.label ?? null), ["Not offered", null]);
});

test("the guide page shows a page fetch as a short summary, never the raw answer", async () => {
  const { callSummary } = await import("../../components/ProofWalkthrough");
  // Shortened from the Hugging Face walkthrough's calls t6 and t7.
  const fetched = (url: string, type: string, answer: string) => ({
    id: "t1",
    at: "",
    tool: "open_address",
    input: { url },
    output: `Asked for: ${url}\nEnded at: ${url}\nHTTP status: 200\nContent type: ${type}\nStart of the answer:\n${answer}`,
  });
  const md = callSummary(fetched("https://docs.composio.dev/docs/authentication/custom-app-vs-managed-app", "text/markdown; charset=utf-8", '---\ncanonical_url: "https://docs.composio.dev/x"\n---\n\n# Managed vs custom auth (/docs/authentication/custom-app-vs-managed-app)\n> Documentation index'));
  assert.equal(md, ["Address: docs.composio.dev/docs/authentication/custom-app-vs-managed-app", "HTTP 200", "Content type: text/markdown", "Title: Managed vs custom auth"].join("\n"));
  const json = callSummary(fetched("https://huggingface.co/.well-known/openid-configuration", "application/json; charset=utf-8", '{"issuer":"https://huggingface.co","registration_endpoint":"https://huggingface.co/oauth/register","token_endpoint":"x","authorization_endpoint":"y","jwks_uri":"z"}')).split("\n");
  assert.ok(json.length <= 5);
  assert.equal(json[2], "Content type: application/json");
  assert.ok(json[3].startsWith("Keys: issuer, registration_endpoint"));
  assert.ok(!json.join("\n").includes("Start of the answer"));
});

// The sign-up method, from small samples shaped like the Dropbox, Slack and HubSpot sign-up tries.
const at = (s: number) => new Date(t0 - 60_000 + s * 1000).toISOString();
const suCall = (id: string, s: number, tool: string, output: string, shot = true) => ({ id, at: at(s), tool, input: {}, output, ...(shot ? { screenshot: `${id}.jpg` } : {}) });
const suCalls = [
  suCall("s1", 1, "look", "Look id: s1\nAddress: https://www.dropbox.com/login\nTitle: Login or Sign Up"),
  suCall("s2", 2, "type", 'Typed the email into [5] "Email"\nLook id: s2'),
  suCall("s3", 3, "click", "Failed: timed out", false),
  suCall("s4", 4, "click", 'Clicked [13] "Agree and sign up"\nLook id: s4\nAddress: https://www.dropbox.com/login\nSTOPPED BY RULE: a CAPTCHA is on the page. Do nothing more; write your report.'),
  suCall("s5", 5, "check_inbox", "No email yet.", false),
];
const signUp = (outcome: "account_created" | "needs_person" | "email_refused" | "stuck" | "failed", calls = suCalls) => ({
  startUrl: "https://www.dropbox.com/developers/apps",
  outcome,
  stop: outcome === "needs_person" ? { reason: "human_check" as const, text: "a CAPTCHA is on the page" } : null,
  summary: "The agent's long summary, never shown.",
  emailsReceived: 0,
  emailLinksOpened: 0,
  finalUrl: null,
  costUsd: null,
  failure: null,
  calls,
});

test("the sign-up calls are a method like any other, first in time, with short labels and the stop frame tagged", () => {
  const v = deriveWalkView([], { saved: { ...w, signUp: signUp("needs_person") }, steps })!;
  assert.deepEqual(v.players.map((p) => p.id), ["primary", "Create by code", "Browser"]);
  const su = v.players[0];
  assert.deepEqual(su.frames.map((f) => f.id), ["s1", "s2", "s3", "s4", "s5"]);
  assert.deepEqual(su.frames.map((f) => f.label), [
    "Looked at dropbox.com/login",
    'Typed the email into "Email"',
    "Tried to click",
    'Clicked "Agree and sign up"',
    "Checked the inbox: no email yet",
  ]);
  // No bracketed element numbers in any label.
  assert.ok(su.frames.every((f) => !/\[\d+\]/.test(f.label)));
  // A call without a screenshot shows the first line of what came back.
  assert.equal(su.frames[2].shot, null);
  assert.equal(su.frames[2].output, "Failed: timed out");
  // Only the stop frame has a tag and a line under it.
  assert.equal(su.frames[3].tag, "needs a person");
  assert.equal(su.frames[3].text, "A person is needed here: a CAPTCHA is on the page.");
  assert.ok(su.frames.filter((f) => f.id !== "s4").every((f) => f.tag === "" && f.text === ""));
  // With the guide's statuses, the sign-up method takes its own chip.
  const g = { ...guide, walkthrough: { ...w, signUp: signUp("needs_person") } };
  const withChips = deriveWalkView([], { saved: g.walkthrough, steps, statuses: methodStatuses(g) })!;
  assert.deepEqual(withChips.players.map((p) => [p.id, p.status?.status, p.status?.label]), [
    ["primary", "blocked", "Blocked: a human check"],
    ["Create by code", "worked", "App created"],
    ["Browser", "blocked", "Blocked: sign-in at step 1"],
  ]);
});

test("live sign-up calls: no chip until the walkthrough is done, even once code stops it", () => {
  const live = (n: number) => suCalls.slice(0, n).map((c, i) => ev(i + 1, c.at, { type: "call", player: playerOf(c), call: c }, `Sign-up: ${c.output.split("\n")[0]}`));
  const before = deriveWalkView(live(3))!;
  assert.equal(before.state, "live");
  assert.deepEqual(before.players.map((p) => [p.id, p.status, p.phase]), [["primary", null, "working"]]);
  assert.equal(before.players[0].title, "The guide's steps");
  assert.equal(before.agent.activity.phrase, "Method 1, the guide's steps: tried to click");
  assert.equal(before.agent.counts, "3 sign-up actions");
  const after = deriveWalkView(live(4), { statuses: [{ name: "primary", status: "blocked", label: "Blocked: a human check" }] })!.players[0];
  assert.equal(after.status, null);
  assert.equal(after.frames[3].tag, "needs a person");
  // The done event's walkthrough keeps the sign-up calls that came through the events.
  const done = { ...w, signUp: signUp("account_created", suCalls.slice(0, 2)) };
  const v = deriveWalkView([...live(2), ev(3, at(10), { type: "done", walkthrough: done }, "Walkthrough finished")], { statuses: methodStatuses({ registration: guide.registration, walkthrough: done }) })!;
  const su = v.players.find((p) => p.id === "primary")!;
  assert.deepEqual(su.frames.map((f) => [f.id, f.seq]), [["s1", 1], ["s2", 2]]);
  assert.deepEqual(su.status, { name: "primary", status: "worked", label: "Account created" });
  assert.equal(su.popSeq, 3);
});

test("an app created for the provider's MCP server only is still a success of the method: green Worked: MCP server only", () => {
  const mcp = (c: (typeof w.calls)[number]) => (c.tool === "create_by_code_result" ? { ...c, output: c.output.replace(/"mcpOnly"\s*:\s*false/, '"mcpOnly": true') } : c);
  const saved = { ...w, calls: w.calls.map(mcp) };
  const chips = methodStatuses({ registration: { result: "allowed", mcpOnly: true }, walkthrough: saved });
  const v = deriveWalkView([], { saved, steps, statuses: chips })!;
  const code = v.players.find((p) => p.id === "Create by code")!;
  assert.deepEqual(code.status, { name: "Create by code", status: "worked", label: "Worked: MCP server only" });
  // A saved run never pops; frames carry no tag of their own (the chip says it once).
  assert.ok(code.frames.every((f) => f.tag === ""));
});

test("a sign-up action shows two frames, the pointer before it and the page after, and what the page said", () => {
  const at = (n: number) => `2026-12-11T12:00:0${n}.000Z`;
  const look = { id: "s1", at: at(1), tool: "look", input: {}, output: "Look id: s1\nAddress: https://x.com/signup\nMessages on the page: none", screenshot: "s1.jpg" };
  const tick = { id: "s2", at: at(2), tool: "tick", input: { n: 4 }, output: 'Ticked [4] "I agree"\nMessages on the page: "This option is required"', screenshot: "s2.jpg", after: "s2-after.jpg", point: { x: 10, y: 20 } };
  const saved = { ...w, calls: [], tries: [], steps: [], signUp: { startUrl: "https://x.com", outcome: "stuck" as const, stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [look, tick] } };
  const v = deriveWalkView([], { saved, steps })!;
  const frames = v.players.find((p) => p.id === "primary")!.frames;
  assert.deepEqual(frames.map((f) => f.shot), ["s1.jpg", "s2.jpg", "s2-after.jpg"]);
  assert.ok(frames[2].label.startsWith("After: "));
  assert.equal(frames[2].text, 'The page says: "This option is required"');
  assert.equal(frames[0].text, "");
});

// The video area: stream and video events agreed with the server (12 December 2026), as synthetic events.
const media = (seq: number, s: number, data: Record<string, unknown>): RunEvent => ({ seq, at: at(s), elapsedMs: s * 1000, kind: "walkthrough", agent: "walkthrough", message: "", data });
const suEv = (seq: number, s: number, c: (typeof suCalls)[number]) => ({ ...ev(seq, at(s), { type: "call", player: playerOf(c), call: c }, ""), elapsedMs: s * 1000 });

test("a live walkthrough shows a method's card from its first event, even a stream before any call", () => {
  const v = deriveWalkView([media(1, 5, { type: "live", method: "primary", url: "/api/walkthrough-live/run-1" })])!;
  assert.equal(v.state, "live");
  assert.deepEqual(v.players.map((p) => [p.id, p.phase]), [["primary", "working"]]);
  assert.deepEqual(v.players[0].media, { kind: "live", url: "/api/walkthrough-live/run-1", since: 5 });
  // Before any event the row waits, with no cards.
  assert.deepEqual(deriveWalkView([], { expected: true })!.players, []);
});

test("a method's video area goes live, then Making the video, then the video, and the next method takes over Working", () => {
  const evs = [
    media(1, 5, { type: "live", method: "primary", url: "/api/walkthrough-live/run-1" }),
    suEv(2, 6, suCalls[0]),
    suEv(3, 7, suCalls[1]),
  ];
  const live = deriveWalkView(evs)!.players[0];
  assert.equal(live.media?.kind, "live");
  assert.deepEqual(live.frames.map((f) => f.n), [1, 2]);
  const ended = deriveWalkView([...evs, media(4, 8, { type: "live_end", method: "primary" })])!;
  // Making the video counts from when the stream ended.
  assert.deepEqual(ended.players[0].media, { kind: "making", since: 8 });
  // The browser method starts: it is the one working now, and the finished sign-up waits for its video.
  const next = deriveWalkView([...evs, media(4, 8, { type: "live_end", method: "primary" }), media(5, 9, { type: "live", method: "Browser", url: "/api/walkthrough-live/run-1" })])!;
  assert.deepEqual(next.players.map((p) => [p.id, p.phase]), [["primary", "finished"], ["Browser", "working"]]);
  const video = deriveWalkView([...evs, media(4, 8, { type: "live_end", method: "primary" }), media(6, 10, { type: "video", method: "primary", url: "/api/walkthrough/dropbox/video-signup.mp4", durationMs: 42_000, bytes: 900_000 })])!;
  assert.deepEqual(video.players[0].media, { kind: "video", url: "/api/walkthrough/dropbox/video-signup.mp4", file: null, durationMs: 42_000, seq: 6 });
  // A video event alone also ends the stream.
  assert.equal(deriveWalkView([evs[0], media(2, 9, { type: "video", method: "primary", url: "/api/walkthrough/dropbox/video-signup.mp4" })])!.players[0].media?.kind, "video");
  // Only our own addresses are used as a source.
  assert.equal(deriveWalkView([media(1, 5, { type: "live", method: "Browser", url: "https://evil.example/x" })]), null);
});

test("video_failed shows the method's last screenshot; so does a method whose stream ended before the run stopped", () => {
  const evs = [media(1, 5, { type: "live", method: "primary", url: "/api/walkthrough-live/run-1" }), suEv(2, 6, suCalls[0]), suEv(3, 7, suCalls[1]), suEv(4, 8, suCalls[2])];
  const failed = deriveWalkView([...evs, media(5, 9, { type: "live_end", method: "primary" }), media(6, 10, { type: "video_failed", method: "primary" })])!;
  // s3 has no screenshot: the last one taken is s2's.
  assert.deepEqual(failed.players[0].media, { kind: "failed", shot: "s2.jpg" });
  // A method whose stream ended before the run stopped did not get its video.
  const cut = deriveWalkView([...evs, media(5, 9, { type: "live_end", method: "primary" })], { runEnded: "error" })!;
  assert.deepEqual(cut.players[0].media, { kind: "failed", shot: "s2.jpg" });
  assert.equal(cut.players[0].stopped, false);
});

test("a run that fails during the walkthrough: the method being worked on is stopped", () => {
  const evs = [media(1, 5, { type: "live", method: "primary", url: "/api/walkthrough-live/run-1" }), suEv(2, 6, suCalls[0]), suEv(3, 7, suCalls[1]), suEv(4, 8, suCalls[2])];
  const error: RunEvent = { seq: 5, at: at(20), elapsedMs: 20_000, kind: "error", message: "The run failed: The run hit its time limit." };
  const v = deriveWalkView([...evs, error], { runEnded: "error" })!;
  assert.equal(v.state, "failed");
  assert.equal(v.reason, "The run hit its time limit.");
  assert.deepEqual(v.players.map((p) => [p.id, p.phase, p.stopped]), [["primary", "finished", true]]);
  // Its video area shows its last screenshot (s3 has none, so s2's).
  assert.deepEqual(v.players[0].media, { kind: "stopped", shot: "s2.jpg" });
  // The page may pass the error itself; an interrupted run says so plainly; an unknown run says nothing.
  assert.equal(deriveWalkView(evs, { runEnded: "error", runError: "This run was interrupted before it finished." })!.reason, "The server stopped before the run finished.");
  assert.equal(deriveWalkView(evs, { runEnded: "error" })!.reason, null);
  assert.equal(deriveWalkView(evs)!.reason, null, "a live walkthrough has no reason");
  // A method with no screenshot yet has no video area when stopped.
  const early = deriveWalkView([media(1, 5, { type: "live", method: "primary", url: "/api/walkthrough-live/run-1" })], { runEnded: "error" })!;
  assert.equal(early.players[0].stopped, true);
  assert.equal(early.players[0].media, null);
});

test("a finished run shows the saved videos; an old guide with none has no video area", () => {
  const videos = [{ method: "Browser", file: "video-browser.mp4", durationMs: 61_000, bytes: 2_000_000 }, { method: "Browser", file: "../x.mp4" }, "junk"];
  const v = deriveWalkView([], { saved: { ...w, videos } as typeof w, steps })!;
  assert.deepEqual(v.players.map((p) => [p.id, p.phase, p.media]), [
    ["Create by code", "finished", null],
    ["Browser", "finished", { kind: "video", url: null, file: "video-browser.mp4", durationMs: 61_000, seq: 0 }],
  ]);
  // The same from the option the page passes once it has read the guide.
  assert.equal(deriveWalkView([...callEvents, doneEvent], { steps, videos })!.players.find((p) => p.id === "Browser")!.media?.kind, "video");
  // The Airtable guide has no videos: no video area at all.
  assert.ok(deriveWalkView([], { saved: w, steps })!.players.every((p) => p.media === null));
  // A stream with no live_end by the time the walkthrough is done is over: the video is being made.
  const done = deriveWalkView([media(0, 1, { type: "live", method: "Browser", url: "/api/walkthrough-live/run-1" }), ...callEvents, doneEvent], { steps })!;
  assert.deepEqual(done.players.find((p) => p.id === "Browser")!.media, { kind: "making", since: doneEvent.elapsedMs / 1000 });
});

test("captions: the action on one line, the page's words or the line's first sentence under it, and key moments", () => {
  const tick = { id: "s2", at: at(2), tool: "tick", input: { n: 4 }, output: 'Ticked [4] "I agree"\nMessages on the page: "This option is required"', screenshot: "s2.jpg", after: "s2-after.jpg", key: "Email verified" };
  const look = { id: "s1", at: at(1), tool: "look", input: {}, output: "Look id: s1\nAddress: https://x.com/signup\nMessages on the page: none", screenshot: "s1.jpg" };
  const saved = { ...w, signUp: { startUrl: "https://x.com", outcome: "stuck" as const, stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [look, tick] } };
  const v = deriveWalkView([], { saved, steps })!;
  const su = v.players.find((p) => p.id === "primary")!.frames;
  assert.deepEqual(su.map((f) => [f.n, f.action, f.note, f.key]), [
    [1, "Looked at x.com/signup", "", null],
    [2, 'Ticked "I agree"', "", null],
    [3, 'After: ticked "I agree"', 'The page says: "This option is required"', "Email verified"],
  ]);
  // Browser calls: "Opened" and the page's short address; under it the first sentence of the line's whatHappened.
  const t4 = v.players.find((p) => p.id === "Browser")!.frames.find((f) => f.id === "t4")!;
  assert.equal(t4.action, `Opened ${String(w.calls.find((c) => c.id === "t4")!.input.url).replace(/^https?:\/\/(www\.)?/, "").split(/[?#]/)[0].replace(/\/+$/, "")}`);
  assert.equal(t4.note, w.steps[3].whatHappened.trim().split(/(?<=[.!?])\s+/)[0]);
  assert.ok(!t4.note.includes(". "), "one sentence only");
  // Live, before the lines are known: no note under a browser call.
  const live = deriveWalkView(callEvents)!.players.find((p) => p.id === "Browser")!.frames;
  assert.ok(live.every((f) => f.note === "" && f.action.startsWith("Opened ")));
});

// The one walkthrough agent (since 12 December 2026): one browser, a "live" event each time it moves to a new method,
// no live_end when it switches, and one video per method cut from the one recording at the end.
// The main method's calls carry no method name, as in the Miro run of 12 December 2026.
const oneAgent = (id: string, s: number, tool: string, method: string, input: Record<string, unknown>, output: string, shot = false) => ({ id, at: at(s), tool, input: { ...input, ...(method === "primary" ? {} : { method }) }, ...(method === "primary" ? {} : { method }), output, ...(shot ? { screenshot: `${id}.jpg` } : {}) });
const steps1 = oneAgent("s1", 1, "screenshot", "Browser", {}, 'Method "Browser" starts now: code gives it about 3 minutes.\nScreenshot of https://developers.x.com/', true);
const steps2 = oneAgent("s2", 2, "read_doc", "Browser", { url: "https://developers.x.com/docs/apps" }, "Asked for: https://developers.x.com/docs/apps\nEnded at: https://developers.x.com/docs/apps\nHTTP status: 200\nTitle: Create an app\n\nLong page text that is never shown.");
const signUp1 = oneAgent("s3", 3, "navigate", "primary", { url: "https://x.com/signup" }, 'Method "primary" starts now: code gives it about 12 minutes.\nNavigated to https://x.com/signup', true);
const mcp1 = oneAgent("s4", 4, "open_address", "X MCP server", { url: "https://mcp.x.com/.well-known/oauth-authorization-server" }, 'Method "X MCP server" starts now: code gives it about 15 minutes.\nAsked for: https://mcp.x.com/.well-known/oauth-authorization-server\nEnded at: https://mcp.x.com/.well-known/oauth-authorization-server\nHTTP status: 200\nContent type: application/json\nStart of the answer:\n{"issuer":"https://mcp.x.com/","client_id":"abc123"}');
const mcp2 = oneAgent("s5", 5, "register_app", "X MCP server", { address: "https://mcp.x.com/register" }, "Result: allowed. HTTP status 201. The provider returned a client ID (hidden), for its MCP server only.");
const oneEv = (seq: number, s: number, c: ReturnType<typeof oneAgent>) => ({ ...ev(seq, at(s), { type: "call", player: playerOf(c), call: c }, ""), elapsedMs: s * 1000 });
const URL_LIVE = "/api/walkthrough-live/run-1";

test("one agent: the live view moves to the method with the newest live event; the one before keeps its screenshots and is not ended", () => {
  const evs = [media(1, 1, { type: "live", method: "Browser", url: URL_LIVE }), oneEv(2, 1, steps1), oneEv(3, 2, steps2), media(4, 3, { type: "live", method: "primary", url: URL_LIVE }), oneEv(5, 3, signUp1)];
  const first = deriveWalkView(evs.slice(0, 3))!;
  assert.deepEqual(first.players.find((p) => p.id === "Browser")!.media, { kind: "live", url: URL_LIVE, since: 1 });
  const v = deriveWalkView(evs)!;
  const browser = v.players.find((p) => p.id === "Browser")!;
  const su = v.players.find((p) => p.id === "primary")!;
  // Only the newest method shows the stream; the earlier one keeps its area with its last screenshot until its video
  // is made at the end (not "Making the video": it has not ended).
  assert.deepEqual(su.media, { kind: "live", url: URL_LIVE, since: 3 });
  assert.deepEqual(browser.media, { kind: "later", shot: "s1.jpg" });
  // In the order the agent took them: the steps check first, then the sign-up.
  assert.deepEqual(v.players.map((p) => [p.id, p.phase]), [["Browser", "finished"], ["primary", "working"]]);
  // Its screenshots are still there.
  assert.deepEqual(browser.frames.filter((f) => f.shot).map((f) => f.id), ["s1"]);
});

test("one agent: each method's video replaces its area when it arrives, and a live_end alone means the video is being made", () => {
  const evs = [media(1, 1, { type: "live", method: "Browser", url: URL_LIVE }), oneEv(2, 1, steps1), media(3, 3, { type: "live", method: "primary", url: URL_LIVE }), oneEv(4, 3, signUp1)];
  const browserVideo = deriveWalkView([...evs, media(5, 9, { type: "video", method: "Browser", url: "/api/walkthrough/x/video-browser.mp4", durationMs: 30_000 })])!;
  assert.deepEqual(browserVideo.players.find((p) => p.id === "Browser")!.media, { kind: "video", url: "/api/walkthrough/x/video-browser.mp4", file: null, durationMs: 30_000, seq: 5 });
  // Sign up still streams until its own end.
  assert.equal(browserVideo.players.find((p) => p.id === "primary")!.media?.kind, "live");
  const ended = deriveWalkView([...evs, media(5, 9, { type: "live_end", method: "primary" })])!;
  assert.deepEqual(ended.players.find((p) => p.id === "primary")!.media, { kind: "making", since: 9 });
  assert.deepEqual(ended.players.find((p) => p.id === "Browser")!.media, { kind: "later", shot: "s1.jpg" }, "an earlier method with no end event of its own keeps its area until its video comes");
  const both = deriveWalkView([...evs, media(5, 9, { type: "live_end", method: "primary" }), media(6, 10, { type: "video", method: "primary", url: "/api/walkthrough/x/video-signup.mp4" }), media(7, 10, { type: "video", method: "Browser", url: "/api/walkthrough/x/video-browser.mp4" })])!;
  assert.deepEqual(both.players.filter((p) => p.media).map((p) => [p.id, p.media!.kind]), [["Browser", "video"], ["primary", "video"]]);
});

test("a call with no screenshot is a plain line (what was fetched or sent, and the result in a few words), never the raw answer", () => {
  const v = deriveWalkView([oneEv(1, 1, steps1), oneEv(2, 2, steps2), oneEv(3, 4, mcp1), oneEv(4, 5, mcp2)])!;
  const browser = v.players.find((p) => p.id === "Browser")!;
  assert.equal(browser.frames[0].line, null, "a call with a screenshot has no line");
  // Code's note that a method starts is not what the call returned; a screenshot is what the agent looked at.
  assert.equal(browser.frames[0].action, "Looked at developers.x.com");
  assert.deepEqual(browser.frames[1].line, { what: "Read developers.x.com/docs/apps", result: 'HTTP 200, "Create an app"' });
  const mcp = v.players.find((p) => p.id === "X MCP server")!;
  assert.deepEqual(mcp.frames.map((f) => f.line), [
    { what: "Opened mcp.x.com/.well-known/oauth-authorization-server", result: "HTTP 200, a JSON answer" },
    { what: "Asked our code to register an app at mcp.x.com/register", result: "app created for the MCP server only (HTTP 201)" },
  ]);
  assert.ok(mcp.frames.every((f) => !JSON.stringify(f.line).includes("abc123")));
});

test("code's registration request shows inside the method it was sent for, like any other action, with no Create by code card", () => {
  const calls = [steps1, signUp1, mcp1, mcp2];
  const evs = calls.map((c, i) => oneEv(i + 1, i + 1, c));
  // Live: the method named on the register_app call; methods in the order the agent took them.
  const live = deriveWalkView(evs)!;
  assert.deepEqual(live.players.map((p) => p.id), ["Browser", "primary", "X MCP server"]);
  assert.deepEqual(live.players[2].frames.map((f) => [f.id, f.byCode]), [["s4", false], ["s5", true]]);
  assert.equal(live.agent.counts, "2 pages", "code's request is not a page");
  // Before the request there is no card for it either.
  assert.deepEqual(deriveWalkView(evs.slice(0, 3))!.players.map((p) => p.id), ["Browser", "primary", "X MCP server"]);

  // Done: with no result of the agent's own, the method's chip is code's answer to the request sent for it.
  const done = { ...w, calls: [], tries: [], steps: [], stoppedAtStep: null, signUp: { ...signUp("stuck", calls) } };
  const registration = { result: "allowed", mcpOnly: true, method: "X MCP server" };
  const chips = methodStatuses({ registration, walkthrough: done });
  assert.equal(chips.find((x) => x.name === "X MCP server")!.label, "Worked: MCP server only");
  const v = deriveWalkView([...evs, ev(5, at(6), { type: "done", walkthrough: done }, "")], { statuses: chips, codeMethod: "X MCP server" })!;
  assert.deepEqual(v.players.map((p) => p.id), ["Browser", "primary", "X MCP server"]);
  assert.deepEqual(v.players[2].status, { name: "X MCP server", status: "worked", label: "Worked: MCP server only" });
  assert.equal(v.players[2].popSeq, 5);
  // The agent's own result wins over code's answer.
  const own = methodStatuses({ registration, walkthrough: { ...done, methodResults: [{ name: "X MCP server", status: "blocked", reason: "r", extras: [], proof: [] }] } });
  assert.equal(own.find((x) => x.name === "X MCP server")!.label, "Blocked");

  // The primary method ("main" before 13 December 2026, number 1 after): the request goes on its card.
  const main = deriveWalkView([...evs, ev(5, at(6), { type: "done", walkthrough: done }, "")], { statuses: chips, codeMethod: "main" })!;
  assert.deepEqual(main.players.map((p) => p.id), ["Browser", "primary", "X MCP server"]);
  assert.ok(main.players[1].frames.some((f) => f.id === "s5" && f.byCode));
  // A card never copies code's result onto another method's chip.
  assert.notEqual(main.players[1].status?.label, "Worked: MCP server only");
  const numbered = [{ ...signUp1, input: { url: "https://x.com/signup", method: 1 } }, { ...mcp2, method: undefined, input: { address: "https://mcp.x.com/register", method: 1 } }];
  const n = deriveWalkView(numbered.map((c, i) => oneEv(i + 1, i + 1, c as unknown as ReturnType<typeof oneAgent>)))!;
  assert.deepEqual(n.players.map((p) => [p.id, p.frames.length]), [["primary", 2]]);
});

test("finish_method ends a method's working state and is not a frame; cards come in method-number order", () => {
  const a = (id: string, s: number, tool: string, method: number, extra: Record<string, unknown> = {}) => ({ id, at: at(s), tool, input: { method, ...extra }, ...(method > 1 ? { method: method === 2 ? "API key" : "Docs" } : {}), output: tool === "screenshot" ? "Screenshot of https://x.com/" : "Clicked.", screenshot: `${id}.jpg` });
  // The agent took method 2 before method 1 in time here; the cards still follow the numbers.
  const calls = [a("s1", 1, "screenshot", 2), a("s2", 2, "finish_method", 2), a("s3", 3, "screenshot", 1), a("s4", 4, "left_click", 1, { target: { ref: "ref_3" } })];
  const evs = calls.map((c, i) => oneEv(i + 1, i + 1, c as unknown as ReturnType<typeof oneAgent>));
  const v = deriveWalkView(evs.slice(0, 2))!;
  assert.deepEqual(v.players.map((p) => [p.id, p.phase, p.frames.length]), [["API key", "finished", 1]], "finished, and its finish is not a frame");
  const all = deriveWalkView(evs)!;
  assert.deepEqual(all.players.map((p) => [p.id, p.phase]), [["primary", "working"], ["API key", "finished"]]);
  // A click on a control with no name known is still a plain sentence.
  assert.equal(all.players[0].frames[1].action, "Clicked on the page");
});

test("the guide's planned methods are waiting cards from the start, in plan order; one the agent adds comes in", () => {
  const a = (id: string, s: number, method: number, name?: string) => ({ id, at: at(s), tool: "screenshot", input: { method }, ...(name ? { method: name } : {}), output: "Screenshot of https://x.com/", screenshot: `${id}.jpg` });
  const planned = ["primary", "API key", "MCP server"];
  const start = deriveWalkView([oneEv(1, 1, a("s1", 1, 1) as unknown as ReturnType<typeof oneAgent>)], { planned })!;
  assert.deepEqual(start.players.map((p) => [p.id, p.phase]), [["primary", "working"], ["API key", "waiting"], ["MCP server", "waiting"]]);
  // A method the agent found on its own gets its card at its number; the plan's methods keep their places.
  const more = deriveWalkView([oneEv(1, 1, a("s1", 1, 1) as unknown as ReturnType<typeof oneAgent>), oneEv(2, 2, a("s2", 2, 4, "Docs route") as unknown as ReturnType<typeof oneAgent>)], { planned })!;
  assert.deepEqual(more.players.map((p) => p.id), ["primary", "API key", "MCP server", "Docs route"]);
  // Once the walkthrough is done, a planned method with no action has no card of its own here.
  const done = deriveWalkView([], { saved: { ...w, calls: [], tries: [], steps: [], signUp: undefined }, planned })!;
  assert.ok(done.players.every((p) => !planned.slice(1).includes(p.id)));
});

test("a replay shows a running method's recording in step with its clock, with no controls; a real run shows the live picture", () => {
  const evs = [media(1, 5, { type: "live", method: "primary", url: URL_LIVE }), suEv(2, 6, suCalls[0])];
  const videos = [{ method: "primary", file: "video-signup.mp4", durationMs: 30_000 }];
  assert.deepEqual(deriveWalkView(evs, { videos })!.players[0].media, { kind: "replay", file: "video-signup.mp4", since: 5 });
  assert.equal(deriveWalkView(evs)!.players[0].media?.kind, "live");
});

test("the live picture follows the agent's newest action: a late or missing live event does not leave it on the method before", () => {
  const a = (id: string, s: number, tool: string, method: number, name: string | undefined, extra: Record<string, unknown> = {}) => ({ id, at: at(s), tool, input: { method, ...extra }, ...(name ? { method: name } : {}), output: tool === "register_app" ? "Result: allowed. HTTP status 201." : "Asked for: https://x.com/doc\\nHTTP status: 200", ...(tool === "left_click" ? { screenshot: `${id}.jpg` } : {}) });
  const ev1 = (seq: number, s: number, c: ReturnType<typeof a>) => oneEv(seq, s, c as unknown as ReturnType<typeof oneAgent>);
  const base = [media(1, 1, { type: "live", method: "primary", url: URL_LIVE }), ev1(2, 1, a("s1", 1, "left_click", 1, undefined)), ev1(3, 2, a("s2", 2, "finish_method", 1, undefined))];
  // Method 2 is code only: a live event comes for it, but it gets no live picture.
  const m2 = [...base, media(4, 3, { type: "live", method: "MCP", url: URL_LIVE }), ev1(5, 3, a("s3", 3, "register_app", 2, "MCP", { address: "https://mcp.x.com/register" }))];
  const v2 = deriveWalkView(m2)!;
  assert.equal(v2.players.find((p) => p.id === "MCP")!.media, null);
  assert.equal(v2.players.find((p) => p.id === "primary")!.phase, "finished");
  // Method 3 starts with no live event of its own. Reading a doc is not browser work: no live picture yet.
  const m3 = [...m2, ev1(6, 4, a("s4", 4, "finish_method", 2, "MCP")), ev1(7, 5, a("s5", 5, "read_doc", 3, "API token", { url: "https://x.com/doc" }))];
  assert.equal(deriveWalkView(m3)!.players.find((p) => p.id === "API token")!.media, null);
  // Its first browser action brings the picture to it.
  const v3 = deriveWalkView([...m3, ev1(8, 6, a("s6", 6, "left_click", 3, "API token"))])!;
  assert.equal(v3.players.find((p) => p.id === "API token")!.media?.kind, "live");
  assert.equal(v3.players.find((p) => p.id === "MCP")!.media, null);
  assert.deepEqual(v3.players.filter((p) => p.phase === "working").map((p) => p.id), ["API token"]);
});

test("once the walkthrough is done, a method's video comes only from the saved videos list (Goibibo, 13 December 2026)", () => {
  const n = doneEvent.seq;
  const at = new Date(t0 + w.durationMs - 1000).toISOString();
  // The old server announced the whole recording under "Sign up" before cutting it, then deleted it.
  const early = ev(n, at, { type: "video", method: "Sign up", url: "/api/walkthrough/airtable/video-signup.mp4", durationMs: 9000, bytes: 1 } as unknown as WalkthroughEventData, "Sign up: the video is ready");
  const browserVideo = ev(n + 1, at, { type: "video", method: "Browser", url: "/api/walkthrough/airtable/video-browser.mp4", durationMs: 4000, bytes: 1 } as unknown as WalkthroughEventData, "Browser: the video is ready");
  const done = { ...doneEvent, seq: n + 2 };

  // While it runs, the event is trusted: Sign up shows its video.
  const live = deriveWalkView([...callEvents, early]);
  assert.equal(live?.players.find((p) => p.id === "primary")?.media?.kind, "video");

  // Done, and the list names no video: Sign up never acted, so it has no card; Browser's video is not shown.
  const v = walkView([...callEvents, early, browserVideo, done].reduce(reduceWalk, EMPTY_WALK), { statuses, videos: [] })!;
  assert.deepEqual(v.players.map((p) => p.id), ["Create by code", "Browser"]);
  assert.notEqual(v.players[1].media?.kind, "video");

  // Done, and the list names Browser's clip: it shows, from the list.
  const v2 = walkView([...callEvents, early, browserVideo, done].reduce(reduceWalk, EMPTY_WALK), { statuses, videos: [{ method: "Browser", file: "video-browser.mp4", durationMs: 4000 }] })!;
  assert.deepEqual(v2.players.map((p) => p.id), ["Create by code", "Browser"]);
  assert.equal(v2.players[1].media?.kind, "video");

  // An old guide lists the primary method's video under "Sign up", and the old event says "Sign up": both are read as
  // today's "primary", so its video is kept.
  const v3 = walkView([...callEvents, early, done].reduce(reduceWalk, EMPTY_WALK), { statuses, videos: [{ method: "Sign up", file: "video-signup.mp4", durationMs: 9000 }] })!;
  assert.equal(v3.players.find((p) => p.id === "primary")?.media?.kind, "video");
});
