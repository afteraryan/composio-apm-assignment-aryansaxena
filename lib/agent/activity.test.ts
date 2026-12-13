// Run with: npm test. Tests the activity alerts (requested, finished, failed, refused) with an injected sender and the
// model-calling functions replaced. No model is called and nothing is sent to ntfy.
import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunDeps } from "./run";
import { Ledger } from "../spend/ledger";
import { currentMeter } from "../spend/meter";
import { VisitorLimits } from "../spend/visitor";
import { finishedText, ordinal, refusalAlert, REFUSAL_WINDOW_MS, resetRefusalAlerts, startedText } from "../spend/activity";
import type { Guide } from "../guide/schema";

process.env.GUIDES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "activity-data-"));
let runGuide: typeof import("./run").runGuide;
before(async () => {
  ({ runGuide } = await import("./run"));
});

const KEYS = ["GUIDE_DEPLOYED", "ANTHROPIC_API_KEY", "NTFY_TOPIC", "NTFY_ACTIVITY", "VISITOR_NEW_GUIDES_PER_DAY", "VISITOR_SEARCHES_PER_DAY", "DAILY_NEW_GUIDES", "NEW_GUIDES_BALANCE_MAX", "SPEND_CAP_USD", "SPEND_RUN_RESERVE_USD", "RUN_MAX_USD", "TRIAGE_MAX_CONCURRENT"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  process.env.GUIDE_DEPLOYED = "1";
  process.env.ANTHROPIC_API_KEY = randomBytes(16).toString("hex");
  process.env.NTFY_TOPIC = `t-${randomBytes(4).toString("hex")}`;
  resetRefusalAlerts();
});
afterEach(() => {
  for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
});

type Sent = [string, string];
const guide = (slug: string): Guide => ({ slug, runId: `${slug}-old`, status: "complete", outcome: "guide", run: { costUsd: 0.5 }, incompleteReason: null }) as unknown as Guide;

function setup(over: { executeThrows?: boolean; notify?: RunDeps["notify"]; cost?: number } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "activity-spend-"));
  const sent: Sent[] = [];
  const d = {
    ledger: new Ledger({ dir, notify: async () => {}, enforce: () => true }),
    visitors: new VisitorLimits({ dir }),
    triageCache: new Map(),
    library: async () => [],
    notify: over.notify ?? (async (t: string, m: string) => void sent.push([t, m])),
    readGuide: async () => null,
    triage: async (input: string) => ({ ok: true as const, name: input, slug: input.toLowerCase().replace(/[^a-z0-9]+/g, "-"), website: null, docsUrlGuess: null, costUsd: 0 }),
    execute: async (_r: unknown, _e: unknown, p: { typed: string }) => {
      const m = currentMeter()!;
      m.grant(1);
      m.record("search", over.cost ?? 0.87);
      if (over.executeThrows) throw new Error("the page could not be read");
      return guide(p.typed.toLowerCase());
    },
  } as unknown as Partial<RunDeps>;
  return { d, sent };
}
const settleAlerts = () => new Promise((r) => setTimeout(r, 50));
const visitorId = "a1b2c3" + randomBytes(5).toString("hex");

test("a new run sends a started alert and a finished alert with the right text", async () => {
  const { d, sent } = setup();
  const r = await runGuide("Typeform", { visitor: visitorId, deps: d });
  assert.ok(r.ok && r.mode === "started");
  await r.finished;
  await settleAlerts();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], ["New guide requested", "Typeform. Requested by visitor a1b2c3. 14 new guides left on the server (15 are added each day, up to 40)."]);
  assert.equal(sent[1][0], "Guide finished");
  assert.match(sent[1][1], /^Typeform: complete in \d+ s, estimated cost \$0\.87\. Estimated total so far \$0\.87 of \$60\.$/);
});

test("an admin run says admin and leaves out the visitor counts", async () => {
  const { d, sent } = setup();
  const r = await runGuide("Typeform", { visitor: visitorId, admin: true, deps: d });
  assert.ok(r.ok);
  await r.finished;
  assert.deepEqual(sent[0], ["New guide requested", "Typeform. Requested by admin."]);
  const entry = (await d.ledger!.snapshot()).entries.find((e) => e.kind === "run");
  assert.equal(entry?.visitor, "admin");
});

test("a failed run sends the failure alert with the plain error message", async () => {
  const { d, sent } = setup({ executeThrows: true });
  const r = await runGuide("Typeform", { visitor: visitorId, deps: d });
  assert.ok(r.ok);
  const out = await r.finished;
  assert.ok(!out.ok);
  await settleAlerts();
  assert.equal(sent[1][0], "Guide failed");
  assert.match(sent[1][1], /^Typeform: failed after \d+ s, estimated cost \$0\.87\. Error: the page could not be read Estimated total so far/);
});

test("a long error message is trimmed to about 200 characters", () => {
  const [, body] = finishedText({ name: "X", ok: false, error: "e".repeat(500), durationMs: 1000, costUsd: 0 });
  assert.ok(body.length < 300);
  assert.ok(body.includes("e".repeat(197) + "..."));
});

test("text helpers: durations, ordinals, incomplete guides", () => {
  assert.equal(finishedText({ name: "T", ok: true, status: "complete", durationMs: 209_000, costUsd: 0.87, totalUsd: 1.02, capUsd: 45 })[1], "T: complete in 3 min 29 s, estimated cost $0.87. Estimated total so far $1.02 of $45.");
  assert.match(finishedText({ name: "T", ok: true, status: "incomplete", durationMs: 5000, costUsd: 0.1 })[1], /^T: incomplete in 5 s/);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  assert.equal(startedText({ name: "T", tag: "abc123", admin: false })[1], "T. Requested by visitor abc123.");
  assert.equal(startedText({ name: "T", tag: "abc123", admin: false, serverLeft: 12, serverPerDay: 15, serverMax: 40 })[1], "T. Requested by visitor abc123. 12 new guides left on the server (15 are added each day, up to 40).");
});

test("a refused visitor sends one alert per limit kind per 10 minutes", async () => {
  const { d, sent } = setup();
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  const first = await runGuide("Alpha", { visitor: visitorId, deps: d });
  assert.ok(first.ok);
  await first.finished;
  await settleAlerts();
  sent.length = 0;
  for (const name of ["Bravo", "Charlie", "Delta"]) {
    const r = await runGuide(name, { visitor: visitorId, deps: d });
    assert.ok(!r.ok && r.httpStatus === 429);
  }
  await settleAlerts();
  assert.deepEqual(sent, [["A visitor was refused", "Refused by the visitor daily limit. Visitor a1b2c3."]]);
});

test("the rate limit is per kind and opens again after 10 minutes", () => {
  const sent: Sent[] = [];
  const n = async (t: string, m: string) => void sent.push([t, m]);
  refusalAlert(n, "spending cap", "v".repeat(16), 1_000);
  refusalAlert(n, "spending cap", "v".repeat(16), 1_000 + REFUSAL_WINDOW_MS - 1);
  refusalAlert(n, "search limit", "v".repeat(16), 1_000 + 5);
  refusalAlert(n, "spending cap", "v".repeat(16), 1_000 + REFUSAL_WINDOW_MS);
  assert.equal(sent.length, 3);
});

test("a third run waits in the queue: no refusal alert, and its New guide requested alert says it is queued", async () => {
  const { d, sent } = setup();
  // Hold two runs open so a third is refused for being busy.
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const slow = { ...d, execute: (async (_r: unknown, _e: unknown, p: { typed: string }) => { await hold; return guide(p.typed.toLowerCase()); }) as unknown as RunDeps["execute"] };
  const a = await runGuide("Slowone", { visitor: visitorId, deps: slow });
  const b = await runGuide("Slowtwo", { visitor: visitorId, deps: slow });
  assert.ok(a.ok && b.ok);
  sent.length = 0;
  const c = await runGuide("Slowthree", { visitor: visitorId, deps: slow });
  assert.ok(c.ok && c.mode === "started");
  await settleAlerts();
  assert.equal(sent.filter(([t]) => t === "A visitor was refused").length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "New guide requested");
  assert.match(sent[0][1], /Waiting for a free slot, next in line\./);
  release();
  await Promise.all([a.ok && a.finished, b.ok && b.finished, c.ok && c.finished]);
});

for (const [label, setEnv] of [
  ["it is not deployed", () => delete process.env.GUIDE_DEPLOYED],
  ["NTFY_TOPIC is unset", () => delete process.env.NTFY_TOPIC],
  ["NTFY_ACTIVITY is off", () => (process.env.NTFY_ACTIVITY = "off")],
  ["NTFY_ACTIVITY is 0", () => (process.env.NTFY_ACTIVITY = "0")],
] as const) {
  test(`nothing is sent when ${label}`, async () => {
    setEnv();
    const { d, sent } = setup();
    const r = await runGuide("Typeform", { visitor: visitorId, deps: d });
    assert.ok(r.ok);
    await r.finished;
    refusalAlert(d.notify!, "spending cap", visitorId);
    await settleAlerts();
    assert.equal(sent.length, 0);
  });
}

test("a sender that throws or rejects does not fail the run", async () => {
  for (const notify of [
    (() => {
      throw new Error("phone is off");
    }) as unknown as RunDeps["notify"],
    (async () => {
      throw new Error("phone is off");
    }) as RunDeps["notify"],
  ]) {
    const { d } = setup({ notify });
    const r = await runGuide("Typeform", { visitor: visitorId, deps: d });
    assert.ok(r.ok && r.mode === "started");
    const out = await r.finished;
    assert.ok(out.ok);
    await settleAlerts();
  }
});
