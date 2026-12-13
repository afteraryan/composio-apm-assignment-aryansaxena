// Run with: npm test. Tests the order of checks in runGuide with the model-calling functions replaced. No model is called.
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
import type { TriageResult } from "./triage";
import type { Guide, RunRecord } from "../guide/schema";
import type { QueryUsage } from "../spend/usage";

// lib/guide/store.ts reads GUIDES_DATA_DIR once, when it is first imported. Point it at a temp folder before run.ts
// (which imports the store) is loaded, so no test writes run logs into the real data folder.
process.env.GUIDES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "run-order-data-"));
let runGuide: typeof import("./run").runGuide;
let loadRun: typeof import("./run").loadRun;
let activeRunCount: typeof import("./run").activeRunCount;
let loadRunUsage: typeof import("./run").loadRunUsage;
before(async () => {
  ({ runGuide, loadRun, activeRunCount, loadRunUsage } = await import("./run"));
});

const KEYS = ["GUIDE_DEPLOYED", "ANTHROPIC_API_KEY", "VISITOR_NEW_GUIDES_PER_DAY", "VISITOR_SEARCHES_PER_DAY", "DAILY_NEW_GUIDES", "NEW_GUIDES_BALANCE_MAX", "TRIAGE_MAX_CONCURRENT", "SPEND_CAP_USD", "SPEND_RUN_RESERVE_USD", "RUN_MAX_USD", "RUN_QUEUE_MAX", "RUN_MAX_MINUTES"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  process.env.GUIDE_DEPLOYED = "1";
  process.env.ANTHROPIC_API_KEY = randomBytes(16).toString("hex");
  for (const k of KEYS.slice(2)) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
});

const calls: string[] = [];
const guide = (slug: string, status = "complete"): Guide => ({ slug, runId: `${slug}-old`, status, outcome: status === "incomplete" ? "incomplete" : "guide", run: { costUsd: 0.5 }, incompleteReason: null }) as unknown as Guide;

type Over = Partial<RunDeps> & { saved?: string[]; statuses?: Record<string, string>; triageSlug?: string; executeCost?: number; executeThrows?: boolean };
function deps(over: Over = {}): Partial<RunDeps> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "run-order-spend-"));
  const savedSlugs = over.saved ?? [];
  return {
    ledger: over.ledger ?? new Ledger({ dir, notify: async () => {}, enforce: () => true }),
    visitors: over.visitors ?? new VisitorLimits({ dir }),
    triageCache: over.triageCache ?? new Map(),
    library: over.library ?? (async () => []),
    readGuide: async (slug: string) => {
      calls.push(`read:${slug}`);
      return savedSlugs.includes(slug) ? guide(slug, over.statuses?.[slug]) : null;
    },
    triage:
      over.triage ??
      (async (input: string) => {
        calls.push("triage");
        return { ok: true as const, name: input, slug: over.triageSlug ?? input.toLowerCase().replace(/[^a-z0-9]+/g, "-"), website: null, docsUrlGuess: null, costUsd: 0 };
      }),
    execute: async (_r: unknown, _e: unknown, p: { typed: string }) => {
      calls.push("execute");
      const m = currentMeter()!;
      m.grant(1);
      m.record("search", over.executeCost ?? 0.4);
      if (over.executeThrows) throw new Error("boom");
      return guide(p.typed.toLowerCase());
    },
  } as unknown as Partial<RunDeps>;
}
const triageCalls = () => calls.filter((c) => c === "triage").length;

test("a typed name that matches a saved guide is returned before triage is paid for", async () => {
  calls.length = 0;
  const r = await runGuide("Slack", { visitor: "v1", deps: deps({ saved: ["slack"] }) });
  assert.ok(r.ok && r.mode === "cached");
  assert.deepEqual(calls, ["read:slack"], "no triage call");
});

test("junk input is refused before anything else happens", async () => {
  calls.length = 0;
  const r = await runGuide("a", { deps: deps() });
  assert.ok(!r.ok && r.httpStatus === 400);
  assert.deepEqual(calls, []);
});

test("on the server without an API key a new run is refused with 503, before triage; a saved guide still opens", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  calls.length = 0;
  const r = await runGuide("Newapp", { deps: deps() });
  assert.ok(!r.ok && r.httpStatus === 503);
  assert.equal(!r.ok && r.error, "Live research is not configured on this server.");
  assert.ok(!calls.includes("triage"));
  const c = await runGuide("slack", { deps: deps({ saved: ["slack"] }) });
  assert.ok(c.ok && c.mode === "cached");
});

test("a saved guide found only after triage is returned without using a visitor slot or a reserve", async () => {
  calls.length = 0;
  const d = deps({ saved: ["notion"], triageSlug: "notion" });
  const r = await runGuide("notion.so", { visitor: "v1", deps: d });
  assert.ok(r.ok && r.mode === "cached");
  assert.deepEqual(calls, ["read:notion-so", "triage", "read:notion"]);
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0);
  assert.equal((await d.visitors!.take("v1", 1)).ok, true, "the slot was not used");
});

test("a new run: visitor slot taken, reserve held, then settled at the run's estimated cost; triage is its own entry", async () => {
  calls.length = 0;
  const d = deps();
  const r = await runGuide("Brandnew", { visitor: "v1", deps: d });
  assert.ok(r.ok && r.mode === "started");
  const out = await r.finished;
  assert.ok(out.ok);
  const s = await d.ledger!.snapshot();
  assert.equal(s.activeRuns, 0);
  assert.deepEqual(s.entries.map((e) => e.kind), ["triage", "run"]);
  assert.equal(s.entries[1].costUsd, 0.4);
  assert.equal(s.entries[1].parts?.search, 0.4);
  assert.equal(s.entries[1].visitor, "v1");
});

test("with VISITOR_NEW_GUIDES_PER_DAY=3 the visitor limit refuses the fourth new guide with 429 and a plain message, and charges nothing", async () => {
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "3";
  const d = deps();
  for (const name of ["alpha", "bravo", "charlie"]) {
    const r = await runGuide(name, { visitor: "v1", deps: d });
    assert.ok(r.ok, JSON.stringify(r));
    await r.finished;
  }
  calls.length = 0;
  const r = await runGuide("delta", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 429);
  assert.equal(!r.ok && r.error, "You have started 3 new guides today, which is the limit for this demo. Guides that already exist still open.");
  assert.ok(!calls.includes("execute"));
  const other = await runGuide("delta", { visitor: "v2", deps: d });
  assert.ok(other.ok, "another visitor is not affected");
  await other.finished;
});

test("a cached guide and joining a run in progress are free for a visitor who is at the limit", async () => {
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  const d = deps({ saved: ["slack"] });
  const first = await runGuide("fresh", { visitor: "v1", deps: d });
  assert.ok(first.ok);
  const again = await runGuide("fresh", { visitor: "v1", deps: d });
  assert.ok(again.ok && again.mode === "attached");
  const cached = await runGuide("slack", { visitor: "v1", deps: d });
  assert.ok(cached.ok && cached.mode === "cached");
  await first.finished;
});

test("the spending cap refuses a new run with 429 and gives the visitor slot back", async () => {
  process.env.SPEND_CAP_USD = "2";
  const d = deps();
  const r = await runGuide("capped", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 429);
  assert.equal(!r.ok && r.error, "Live research has reached its spending limit for now. The guides in the library still work.");
  assert.equal((await d.visitors!.take("v1", 1)).ok, true, "the slot was returned");
});

test("a failed run is still settled at what it spent, and a run that failed before any query gives the slot back", async () => {
  const d = deps({ executeThrows: true, executeCost: 0.6 });
  const r = await runGuide("failing", { visitor: "v1", deps: d });
  assert.ok(r.ok);
  const out = await r.finished;
  assert.ok(!out.ok);
  const s = await d.ledger!.snapshot();
  const run = s.entries.find((e) => e.kind === "run")!;
  assert.equal(run.costUsd, 0.6);
  assert.equal(run.outcome, "failed");

  const early = deps();
  early.execute = (async () => {
    throw new Error("early");
  }) as unknown as RunDeps["execute"];
  const e = await runGuide("earlyapp", { visitor: "v9", deps: early });
  assert.ok(e.ok);
  await e.finished;
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  assert.equal((await early.visitors!.take("v9", 1)).ok, true, "no paid query ran, so the slot came back");
});

test("on the server refresh needs the admin secret: without it the saved guide is returned and nothing runs", async () => {
  calls.length = 0;
  const r = await runGuide("slack", { refresh: true, visitor: "v1", deps: deps({ saved: ["slack"] }) });
  assert.ok(r.ok && r.mode === "cached");
  assert.ok(!calls.includes("execute"));
});

test("an admin refresh runs, skips the visitor limit, and still counts in the record", async () => {
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  calls.length = 0;
  const d = deps({ saved: ["slack"] });
  const r = await runGuide("slack", { refresh: true, admin: true, visitor: "v1", deps: d });
  assert.ok(r.ok && r.mode === "started");
  await r.finished;
  assert.ok(calls.includes("execute"));
  assert.equal((await d.ledger!.snapshot()).entries.filter((e) => e.kind === "run").length, 1);
});

test("locally nothing is limited: a refresh runs and the visitor limit does not apply", async () => {
  delete process.env.GUIDE_DEPLOYED;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  const d = deps({ saved: ["slack"] });
  d.ledger = new Ledger({ dir: mkdtempSync(path.join(os.tmpdir(), "run-order-local-")), notify: async () => {} });
  const r = await runGuide("slack", { refresh: true, deps: d });
  assert.ok(r.ok && r.mode === "started");
  await r.finished;
  assert.equal((await d.ledger.snapshot()).entries.filter((e) => e.kind === "run").length, 1);
});

// ---- triage limits ----

test("a repeated search is not paid for twice: the verdict is remembered by trimmed, lower case, single-spaced input", async () => {
  calls.length = 0;
  const d = deps({ saved: ["notion"], triageSlug: "notion" });
  const a = await runGuide("Notion  Labs", { visitor: "v1", deps: d });
  const b = await runGuide("  notion labs ", { visitor: "v1", deps: d });
  assert.ok(a.ok && b.ok && a.mode === "cached" && b.mode === "cached");
  assert.equal(triageCalls(), 1);
  assert.equal((await d.ledger!.snapshot()).entries.filter((e) => e.kind === "triage").length, 1, "one paid call, one entry");
});

test("a rejected verdict is remembered too, and the person still gets the same answer", async () => {
  calls.length = 0;
  const reject = async (): Promise<TriageResult> => {
    calls.push("triage");
    return { ok: false, message: "This does not look like an app or website.", costUsd: 0 };
  };
  const d = deps({ triage: reject as unknown as RunDeps["triage"] });
  const a = await runGuide("blorp blorp", { visitor: "v1", deps: d });
  const b = await runGuide("Blorp Blorp", { visitor: "v1", deps: d });
  assert.ok(!a.ok && a.httpStatus === 400 && !b.ok && b.httpStatus === 400);
  assert.equal(triageCalls(), 1);
});

test("the memory of verdicts is bounded: the oldest are dropped", async () => {
  const { TRIAGE_CACHE_SIZE } = await import("./run");
  const cache = new Map<string, TriageResult>();
  const d = deps({ triageCache: cache, saved: [] });
  d.execute = (async () => guide("x")) as unknown as RunDeps["execute"];
  process.env.VISITOR_SEARCHES_PER_DAY = "100000";
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  for (let i = 0; i < TRIAGE_CACHE_SIZE + 5; i++) await runGuide(`app number ${i}`, { visitor: "v1", deps: d });
  assert.equal(cache.size, TRIAGE_CACHE_SIZE);
  assert.ok(!cache.has("app number 0") && cache.has(`app number ${TRIAGE_CACHE_SIZE + 4}`));
});

test("on the server a failed triage call gives 503, starts no run, and is not remembered", async () => {
  calls.length = 0;
  const failed = async (): Promise<TriageResult> => {
    calls.push("triage");
    return { ok: false, message: "Live research is not available right now. The guides in the library still work.", costUsd: 0, unavailable: true };
  };
  const d = deps({ triage: failed as unknown as RunDeps["triage"] });
  const a = await runGuide("flaky app", { visitor: "v1", deps: d });
  const b = await runGuide("flaky app", { visitor: "v1", deps: d });
  assert.ok(!a.ok && a.httpStatus === 503 && !b.ok && b.httpStatus === 503);
  assert.equal(!a.ok && a.error, "Live research is not available right now. The guides in the library still work.");
  assert.equal(triageCalls(), 2, "nothing was remembered");
  assert.ok(!calls.includes("execute"));
});

test("locally a local guess after a failed triage call still starts a run, and is not remembered either", async () => {
  delete process.env.GUIDE_DEPLOYED;
  delete process.env.ANTHROPIC_API_KEY;
  calls.length = 0;
  const guess = async (input: string): Promise<TriageResult> => {
    calls.push("triage");
    return { ok: true, name: input, slug: "guessed", website: null, docsUrlGuess: null, costUsd: 0, fallback: true };
  };
  const d = deps({ triage: guess as unknown as RunDeps["triage"] });
  d.ledger = new Ledger({ dir: mkdtempSync(path.join(os.tmpdir(), "run-order-local-")), notify: async () => {} });
  const a = await runGuide("guessed", { deps: d });
  assert.ok(a.ok);
  await a.finished;
  const b = await runGuide("guessed", { deps: d });
  assert.ok(b.ok);
  await b.finished;
  assert.equal(triageCalls(), 2);
});

test("on the server no triage call is paid for once the spending cap is reached", async () => {
  process.env.SPEND_CAP_USD = "2";
  calls.length = 0;
  const d = deps();
  await d.ledger!.record({ kind: "other", slug: null, runId: null, costUsd: 2, parts: null, outcome: "done", apiKeySource: null, visitor: null, durationMs: 1 });
  const r = await runGuide("late arrival", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 429);
  assert.equal(!r.ok && r.error, "Live research has reached its spending limit for now. The guides in the library still work.");
  assert.equal(triageCalls(), 0);
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0, "the check reserves nothing");
});

test("only a few triage calls run at once: the extra search gets 429, and the counter is released on every path", async () => {
  process.env.TRIAGE_MAX_CONCURRENT = "1";
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const slow = async (input: string): Promise<TriageResult> => {
    await gate;
    return { ok: false, message: `no: ${input}`, costUsd: 0 };
  };
  const d = deps({ triage: slow as unknown as RunDeps["triage"] });
  const first = runGuide("first query", { visitor: "v1", deps: d });
  await new Promise((r) => setTimeout(r, 20));
  const second = await runGuide("second query", { visitor: "v2", deps: d });
  assert.ok(!second.ok && second.httpStatus === 429);
  assert.equal(!second.ok && second.error, "The server is busy checking other searches. Try again in a moment.");
  assert.equal((await d.visitors!.takeSearch("v2", 1)).ok, true, "a refused search is not counted against the visitor");
  open();
  const done = await first;
  assert.ok(!done.ok && done.httpStatus === 400);
  // Released after a normal end, and after a throw.
  const throwing = deps({ triage: (async () => { throw new Error("process died"); }) as unknown as RunDeps["triage"] });
  await assert.rejects(runGuide("third query", { visitor: "v3", deps: throwing }), /process died/);
  const after = await runGuide("fourth query", { visitor: "v4", deps: deps() });
  assert.ok(after.ok, "the slot was released, so a new search is not refused as busy");
  await after.finished;
});

test("each visitor may make 20 paid searches a day by default; saved guides and remembered verdicts are free; admin is exempt", async () => {
  process.env.VISITOR_SEARCHES_PER_DAY = "3";
  const d = deps({ saved: ["slack"] });
  assert.equal((await runGuide("slack", { visitor: "v1", deps: d })).ok, true, "a saved guide costs no search");
  const a = await runGuide("one app", { visitor: "v1", deps: d });
  assert.ok(a.ok);
  await a.finished;
  const again = await runGuide("one app", { visitor: "v1", deps: d });
  assert.ok(again.ok, "the same search again skips the paid name check, but a new run counts one search");
  if (again.ok) await again.finished;
  const b = await runGuide("two app", { visitor: "v1", deps: d });
  assert.ok(b.ok);
  await b.finished;
  calls.length = 0;
  const c = await runGuide("three app", { visitor: "v1", deps: d });
  assert.ok(!c.ok && c.httpStatus === 429);
  assert.equal(!c.ok && c.error, "You have searched for 3 new apps today, which is the limit for this demo. Guides that already exist still open.");
  assert.equal(triageCalls(), 0, "refused before the paid call");
  const other = await runGuide("three app", { visitor: "v2", deps: d });
  assert.ok(other.ok);
  await other.finished;
  const admin = await runGuide("four app", { visitor: "v1", admin: true, deps: d });
  assert.ok(admin.ok);
  await admin.finished;
});

test("the default is 20 searches a day", async () => {
  const d = deps();
  d.triage = (async (input: string) => ({ ok: false, message: `no: ${input}`, costUsd: 0 })) as unknown as RunDeps["triage"];
  for (let i = 0; i < 20; i++) assert.equal((await runGuide(`query ${i}`, { visitor: "v1", deps: d })).ok, false);
  const r = await runGuide("query 20", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 429 && /searched for 20 new apps today/.test(r.error));
});

// ---- the whole-server daily limit ----

test("the server starts at most 15 new guides a day by default; saved guides still open; admin runs are exempt", async () => {
  process.env.DAILY_NEW_GUIDES = "2";
  const d = deps({ saved: ["slack"] });
  for (const [name, v] of [["aapp", "v1"], ["bbpp", "v2"]] as const) {
    const r = await runGuide(name, { visitor: v, deps: d });
    assert.ok(r.ok, JSON.stringify(r));
    await r.finished;
  }
  const refused = await runGuide("ccpp", { visitor: "v3", deps: d });
  assert.ok(!refused.ok && refused.httpStatus === 429);
  assert.equal(!refused.ok && refused.error, "This demo has reached its limit of new guides for today. The guides in the library still work. Try again tomorrow.");
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0, "no reserve was taken");
  const cached = await runGuide("slack", { visitor: "v3", deps: d });
  assert.ok(cached.ok && cached.mode === "cached");
  const admin = await runGuide("ccpp", { visitor: "v3", admin: true, deps: d });
  assert.ok(admin.ok && admin.mode === "started");
  await admin.finished;
});

test("a run that failed before any query gives its place in the daily limit back", async () => {
  process.env.DAILY_NEW_GUIDES = "1";
  const d = deps();
  const early = d.execute;
  d.execute = (async () => {
    throw new Error("early");
  }) as unknown as RunDeps["execute"];
  const a = await runGuide("early one", { visitor: "v1", deps: d });
  assert.ok(a.ok);
  await a.finished;
  d.execute = early!;
  const b = await runGuide("second one", { visitor: "v2", deps: d });
  assert.ok(b.ok, "the place was returned");
  await b.finished;
});

// ---- two requests for the same new app ----

test("two requests for the same new app at the same moment start one run; the other joins it and gives its reserve and slot back", async () => {
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  const d = deps();
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const quick = d.execute!;
  let executions = 0;
  d.execute = (async (...args: Parameters<RunDeps["execute"]>) => {
    executions++;
    await gate;
    return quick(...args);
  }) as RunDeps["execute"];
  const [a, b] = await Promise.all([runGuide("racer", { visitor: "v1", deps: d }), runGuide("racer", { visitor: "v2", deps: d })]);
  assert.ok(a.ok && b.ok);
  assert.deepEqual([a.mode, b.mode].sort(), ["attached", "started"]);
  assert.equal(a.runId, b.runId, "both follow the same run");
  const s = await d.ledger!.snapshot();
  assert.equal(s.activeRuns, 1, "one reserve is left open");
  const joiner = a.mode === "attached" ? "v1" : "v2";
  const starter = joiner === "v1" ? "v2" : "v1";
  assert.equal((await d.visitors!.take(joiner, 1)).ok, true, "the joining visitor's slot was given back");
  assert.equal((await d.visitors!.take(starter, 1)).ok, false, "the starting visitor's slot is used");
  open();
  await Promise.all([a.finished, b.finished]);
  assert.equal(executions, 1);
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0);
});

// ---- saved guides that never finished ----

test("on the server a saved guide that never finished is not served to a visitor: a fresh run starts, counted like any new run", async () => {
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "1";
  const d = deps({ saved: ["halfdone"], statuses: { halfdone: "incomplete" } });
  const r = await runGuide("halfdone", { visitor: "v1", deps: d });
  assert.ok(r.ok && r.mode === "started", JSON.stringify(r));
  await r.finished;
  assert.equal((await d.ledger!.snapshot()).entries.filter((e) => e.kind === "run").length, 1, "counted in the spend record");
  const second = await runGuide("halfdone", { visitor: "v1", deps: d });
  assert.ok(!second.ok && second.httpStatus === 429, "and in the visitor's limit");
});

test("an admin still gets the saved incomplete guide, and finished answers such as no_oauth stay cached for everyone", async () => {
  const d = deps({ saved: ["halfdone", "nooauth"], statuses: { halfdone: "incomplete", nooauth: "no_oauth" } });
  const admin = await runGuide("halfdone", { visitor: "v1", admin: true, deps: d });
  assert.ok(admin.ok && admin.mode === "cached");
  const visitor = await runGuide("nooauth", { visitor: "v1", deps: d });
  assert.ok(visitor.ok && visitor.mode === "cached");
});

// ---- the queue ----

const BAL = { perDay: 15, max: 40 };
/** Runs that wait until the test opens their gate by name. Records the order in which runs began executing. */
function gated(o: { syncThrow?: string[]; asyncFail?: string[]; outcome?: Record<string, string> } = {}) {
  const d = deps();
  const quick = d.execute!;
  const started: string[] = [];
  const gates = new Map<string, { promise: Promise<void>; open: () => void }>();
  const gate = (name: string) => {
    if (!gates.has(name)) {
      let open!: () => void;
      gates.set(name, { promise: new Promise<void>((r) => (open = r)), open });
    }
    return gates.get(name)!;
  };
  d.execute = ((...args: Parameters<RunDeps["execute"]>) => {
    const name = args[2].typed;
    started.push(name);
    if (o.syncThrow?.includes(name)) throw new Error("cannot start " + name);
    return (async () => {
      await gate(name).promise;
      if (o.asyncFail?.includes(name)) throw new Error("boom " + name);
      const g = (await quick(...args)) as unknown as Record<string, unknown>;
      return (o.outcome?.[name] ? { ...g, outcome: o.outcome[name] } : g) as unknown as Guide;
    })();
  }) as RunDeps["execute"];
  return { d, started, open: (name: string) => gate(name).open() };
}
/** A waiting run starts a moment after the run before it ended (its mark is cleared first). */
const tick = () => new Promise((r) => setTimeout(r, 50));
const queueMessages = (runId: string) => loadRun(runId).then((r) => r!.events.filter((e) => e.data?.queued === true).map((e) => e.message));
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};

test("a third run waits in a first in first out queue and starts by itself when a slot frees", async () => {
  const { d, started, open } = gated();
  const a = ok(await runGuide("qa", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("qb", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("qc", { visitor: "v3", deps: d }));
  const e = ok(await runGuide("qd", { visitor: "v4", deps: d }));
  assert.equal(c.mode, "started", "answers as for a started run");
  assert.deepEqual(started, ["qa", "qb"], "only two execute");
  // The reserve and the server balance slot are taken when a run is queued.
  assert.equal((await d.ledger!.snapshot()).activeRuns, 4);
  assert.equal(await d.visitors!.balance(BAL), 11);
  // The run exists with events while it waits, and says how many are ahead.
  assert.deepEqual(await queueMessages(c.runId), ["Waiting for a free slot. You are next."]);
  assert.deepEqual(await queueMessages(e.runId), ["Waiting for a free slot. 1 guide is ahead of this one."]);

  open("qa");
  await a.finished;
  await tick();
  assert.deepEqual(started, ["qa", "qb", "qc"], "the first one waiting starts first");
  assert.deepEqual(await queueMessages(e.runId), ["Waiting for a free slot. 1 guide is ahead of this one.", "Waiting for a free slot. You are next."], "the position is announced again when it changes");
  const cRun = await loadRun(c.runId);
  const first = cRun!.events.find((ev) => ev.data?.queued !== true)!;
  assert.equal(first.message, "Writing a guide for qc");
  assert.ok(first.elapsedMs < 1000, "run time counts from the start, not from the queue");

  open("qb");
  open("qc");
  open("qd");
  await Promise.all([b.finished, c.finished, e.finished]);
  assert.deepEqual(started, ["qa", "qb", "qc", "qd"]);
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0);
});

test("a second request for an app that is queued joins that run, with no second reserve or slot", async () => {
  const { d, open } = gated();
  const a = ok(await runGuide("ja", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("jb", { visitor: "v1", deps: d }));
  const c = ok(await runGuide("jc", { visitor: "v1", deps: d }));
  const before = { open: (await d.ledger!.snapshot()).activeRuns, balance: await d.visitors!.balance(BAL) };
  const again = ok(await runGuide("jc", { visitor: "v2", deps: d }));
  assert.equal(again.mode, "attached");
  assert.equal(again.runId, c.runId);
  assert.deepEqual({ open: (await d.ledger!.snapshot()).activeRuns, balance: await d.visitors!.balance(BAL) }, before);
  for (const n of ["ja", "jb", "jc"]) open(n);
  await Promise.all([a.finished, b.finished, c.finished]);
});

test("when the queue is full the request gets 429 with a plain message, and nothing stays reserved", async () => {
  process.env.RUN_QUEUE_MAX = "1";
  const { d, open } = gated();
  const a = ok(await runGuide("fa", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("fb", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("fc", { visitor: "v3", deps: d }));
  const refused = await runGuide("fd", { visitor: "v4", deps: d });
  assert.ok(!refused.ok && refused.httpStatus === 429);
  assert.equal(!refused.ok && refused.error, "Many guides are waiting to be written right now. Try again in a few minutes.");
  assert.equal((await d.ledger!.snapshot()).activeRuns, 3, "no reserve for the refused request");
  assert.equal(await d.visitors!.balance(BAL), 12, "no balance slot for the refused request");
  for (const n of ["fa", "fb", "fc"]) open(n);
  await Promise.all([a.finished, b.finished, c.finished]);
});

test("a run that fails still starts the next waiting run, and the queue is not stranded", async () => {
  const { d, started, open } = gated({ asyncFail: ["xa"] });
  const a = ok(await runGuide("xa", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("xb", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("xc", { visitor: "v3", deps: d }));
  open("xa");
  const out = await a.finished;
  await tick();
  assert.ok(!out.ok);
  assert.deepEqual(started, ["xa", "xb", "xc"]);
  open("xb");
  open("xc");
  await Promise.all([b.finished, c.finished]);
  const later = ok(await runGuide("xd", { visitor: "v4", deps: d }));
  open("xd");
  await later.finished;
  assert.deepEqual(started, ["xa", "xb", "xc", "xd"], "a new run starts at once because both slots were freed");
});

test("a queued run that cannot start fails alone: its reserve and slot are released and the next one starts", async () => {
  const { d, started, open } = gated({ syncThrow: ["sc"] });
  const a = ok(await runGuide("sa", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("sb", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("sc", { visitor: "v3", deps: d }));
  const e = ok(await runGuide("sd", { visitor: "v4", deps: d }));
  assert.equal(await d.visitors!.balance(BAL), 11);
  open("sa");
  await a.finished;
  const cOut = await c.finished;
  await tick();
  assert.ok(!cOut.ok);
  assert.deepEqual(started, ["sa", "sb", "sc", "sd"], "the run after it still started");
  const cRun = await loadRun(c.runId);
  assert.equal(cRun!.events.at(-1)!.kind, "error");
  assert.match(cRun!.events.at(-1)!.message, /^The run could not start: cannot start sc/);
  const snap = await d.ledger!.snapshot();
  assert.equal(snap.activeRuns, 2, "only sb and sd hold a reserve");
  assert.equal(snap.entries.filter((x) => x.kind === "run").length, 1, "only sa is in the record; the run that never started cost nothing");
  assert.equal(await d.visitors!.balance(BAL), 12, "its balance slot came back");
  open("sb");
  open("sd");
  await Promise.all([b.finished, e.finished]);
});

test("a reserve taken for a waiting run is marked, so a restart settles it at zero, and is unmarked when it starts", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "run-order-queued-"));
  const first = new Ledger({ dir, notify: async () => {}, enforce: () => true, bootId: "boot-one" });
  await first.reserve({ runId: "w1", slug: "w1", visitor: null, queued: true });
  await first.reserve({ runId: "w2", slug: "w2", visitor: null, queued: true });
  await first.markStarted("w2");
  const second = new Ledger({ dir, notify: async () => {}, enforce: () => true, bootId: "boot-two" });
  const s = await second.snapshot();
  const by = Object.fromEntries(s.entries.map((e) => [e.runId, e]));
  assert.equal(by.w1.costUsd, 0);
  assert.equal(by.w1.outcome, "interrupted_while_waiting");
  assert.equal(by.w2.costUsd, 3.5, "a run that had started is still charged the full reserve");
});

// ---- no limit per visitor by default ----

test("by default one visitor can start any number of new guides; the limit works again when the variable is set", async () => {
  const d = deps();
  for (const name of ["na", "nb", "nc", "nd", "ne"]) {
    const r = ok(await runGuide(name, { visitor: "v1", deps: d }));
    await r.finished;
  }
  for (const off of ["", "0", "off"]) {
    process.env.VISITOR_NEW_GUIDES_PER_DAY = off;
    const r = ok(await runGuide("nf" + off.length, { visitor: "v1", deps: d }));
    await r.finished;
  }
  process.env.VISITOR_NEW_GUIDES_PER_DAY = "2";
  const e2 = deps();
  for (const name of ["oa", "ob"]) await ok(await runGuide(name, { visitor: "v9", deps: e2 })).finished;
  const refused = await runGuide("oc", { visitor: "v9", deps: e2 });
  assert.ok(!refused.ok && refused.httpStatus === 429);
  assert.equal(!refused.ok && refused.error, "You have started 2 new guides today, which is the limit for this demo. Guides that already exist still open.");
});

test("with no visitor limit the server balance still applies", async () => {
  process.env.DAILY_NEW_GUIDES = "1";
  const d = deps();
  await ok(await runGuide("balone", { visitor: "v1", deps: d })).finished;
  const refused = await runGuide("baltwo", { visitor: "v2", deps: d });
  assert.ok(!refused.ok && refused.httpStatus === 429 && /limit of new guides for today/.test(refused.error));
});

// ---- wrong names ----

test("a name the check rejects starts no run and takes nothing from the server balance", async () => {
  calls.length = 0;
  const reject = async (): Promise<TriageResult> => ({ ok: false, message: "This does not look like an app or website.", costUsd: 0 });
  const d = deps({ triage: reject as unknown as RunDeps["triage"] });
  const before = await d.visitors!.balance(BAL);
  const r = await runGuide("qwertyuiop", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 400);
  assert.ok(!calls.includes("execute"));
  assert.equal((await d.ledger!.snapshot()).activeRuns, 0, "no reserve");
  assert.equal(await d.visitors!.balance(BAL), before, "no slot");
});

test("a run that ends as provider_not_found keeps its slot, like any other run that did paid work", async () => {
  const { d, open } = gated({ outcome: { zzapp: "provider_not_found" } });
  const r = ok(await runGuide("zzapp", { visitor: "v1", deps: d }));
  open("zzapp");
  await r.finished;
  assert.equal(await d.visitors!.balance(BAL), 14);
});

// ---- the waiting mark, the loophole, the time limit ----

test("markStarted is called before execute, for a run that starts at once and for one that waited", async () => {
  const { d, open } = gated();
  const order: string[] = [];
  const real = d.ledger!.markStarted.bind(d.ledger);
  d.ledger!.markStarted = async (id: string) => {
    order.push("mark:" + id.split("-")[0]);
    await real(id);
  };
  const exec = d.execute!;
  d.execute = ((...a: Parameters<RunDeps["execute"]>) => {
    order.push("exec:" + a[2].typed);
    return exec(...a);
  }) as RunDeps["execute"];
  const a = ok(await runGuide("ma", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("mb", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("mc", { visitor: "v3", deps: d }));
  assert.deepEqual(order, ["mark:ma", "exec:ma", "mark:mb", "exec:mb"]);
  open("ma");
  await a.finished;
  await tick();
  assert.deepEqual(order.slice(4), ["mark:mc", "exec:mc"], "the waiting run is unmarked before it executes");
  assert.equal(Object.values((await d.ledger!.snapshot()).open).filter((r) => r.queued).length, 0, "no reserve is still marked as waiting");
  open("mb");
  open("mc");
  await Promise.all([b.finished, c.finished]);
});

test("a failing markStarted fails that run through the abort path, frees its slot and the next waiting run starts", async () => {
  const { d, started, open } = gated();
  const real = d.ledger!.markStarted.bind(d.ledger);
  d.ledger!.markStarted = async (id: string) => {
    if (id.startsWith("fc")) throw new Error("disk full");
    await real(id);
  };
  const a = ok(await runGuide("fa1", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("fb1", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("fc1", { visitor: "v3", deps: d }));
  const e = ok(await runGuide("fd1", { visitor: "v4", deps: d }));
  assert.equal(await d.visitors!.balance(BAL), 11);
  open("fa1");
  await a.finished;
  const cOut = await c.finished;
  await tick();
  assert.ok(!cOut.ok);
  assert.deepEqual(started, ["fa1", "fb1", "fd1"], "fc1 never executed and the next run started");
  assert.equal(activeRunCount(), 2, "the failed run gave its slot back, so only fb1 and fd1 execute");
  assert.match((await loadRun(c.runId))!.events.at(-1)!.message, /^The run could not start: disk full/);
  assert.equal((await d.ledger!.snapshot()).activeRuns, 2, "its reserve was released");
  assert.equal(await d.visitors!.balance(BAL), 12, "its balance slot came back");
  open("fb1");
  open("fd1");
  await Promise.all([b.finished, e.finished]);
  assert.equal(activeRunCount(), 0);
});

test("repeating a search for an app whose saved guide is incomplete counts against the daily searches, without counting the first request twice", async () => {
  process.env.VISITOR_SEARCHES_PER_DAY = "3";
  const d = deps({ saved: ["halfdone"], statuses: { halfdone: "incomplete" } });
  const first = ok(await runGuide("halfdone", { visitor: "v1", deps: d }));
  await first.finished;
  assert.equal((await d.visitors!.takeSearch("v1", 100)).used, 2, "the first request used one search: the name check counted it and the run did not add another");
  const second = ok(await runGuide("halfdone", { visitor: "v1", deps: d }));
  await second.finished;
  assert.equal(triageCalls() >= 1, true);
  const third = await runGuide("halfdone", { visitor: "v1", deps: d });
  assert.ok(!third.ok && third.httpStatus === 429, "the third request, with its name check remembered, is refused");
  assert.equal(!third.ok && third.error, "You have searched for 3 new apps today, which is the limit for this demo. Guides that already exist still open.");
  const admin = await runGuide("halfdone", { visitor: "v1", admin: true, deps: d });
  assert.ok(admin.ok && admin.mode === "cached", "admin is exempt");
});

test("a run that goes past the whole-run time limit ends as failed with a plain message, is settled at its cost so far, frees its slot, and the queue moves on; a late result changes nothing", async () => {
  process.env.RUN_MAX_MINUTES = "0.0005";
  const d = deps();
  const quick = d.execute!;
  let lateOpen!: () => void;
  const late = new Promise<void>((r) => (lateOpen = r));
  const lateResult: string[] = [];
  d.execute = (async (...args: Parameters<RunDeps["execute"]>) => {
    if (args[2].typed === "slow") {
      const m = currentMeter()!;
      m.grant(1);
      m.record("search", 0.7);
      await late;
      lateResult.push("returned");
      m.grant(1); // refused after the limit: throws
      lateResult.push("not reached");
      return guide("slow");
    }
    return quick(...args);
  }) as RunDeps["execute"];
  const slowA = ok(await runGuide("slow", { visitor: "v1", deps: d }));
  const next = ok(await runGuide("tb", { visitor: "v2", deps: d }));
  const out = await slowA.finished;
  assert.ok(!out.ok && out.error === "The run took too long and was stopped.");
  const nextOut = await next.finished;
  assert.ok(nextOut.ok);
  const snap = await d.ledger!.snapshot();
  const entry = snap.entries.find((e) => e.runId === slowA.runId)!;
  assert.equal(entry.outcome, "stopped_by_time_limit");
  assert.equal(entry.costUsd, 0.7);
  assert.equal(snap.activeRuns, 0);
  assert.equal(activeRunCount(), 0);
  lateOpen();
  await tick();
  assert.deepEqual(lateResult, ["returned"], "the abandoned work cannot start another query");
  const after = await d.ledger!.snapshot();
  assert.equal(after.entries.filter((e) => e.runId === slowA.runId).length, 1, "settled once");
  assert.equal(activeRunCount(), 0, "the count was not decremented twice");
  const log = await loadRun(slowA.runId);
  assert.equal(log!.events.filter((e) => e.kind === "done").length, 0);
});

test("a run whose success handler throws still ends, frees its slot and starts the next waiting run", async () => {
  const { d, started, open } = gated();
  const quick = d.execute!;
  d.execute = ((...args: Parameters<RunDeps["execute"]>) => {
    if (args[2].typed === "bad") return (async () => ({ slug: "bad" }) as unknown as Guide)();
    return quick(...args);
  }) as RunDeps["execute"];
  const a = ok(await runGuide("bad", { visitor: "v1", deps: d }));
  const b = ok(await runGuide("good", { visitor: "v2", deps: d }));
  const c = ok(await runGuide("next", { visitor: "v3", deps: d }));
  await a.finished;
  await tick();
  assert.deepEqual(started, ["good", "next"], "next started after bad ended (bad is not recorded: its execute is replaced)");
  open("good");
  open("next");
  await Promise.all([b.finished, c.finished]);
  assert.equal(activeRunCount(), 0);
});

const usageOf = (step: string, stage: QueryUsage["stage"], costUsd: number): QueryUsage => ({
  step,
  stage,
  startedAt: new Date().toISOString(),
  endedAt: new Date().toISOString(),
  durationMs: 0,
  costUsd,
  measured: true,
  models: [{ model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, costUsd }],
});

for (const fails of [false, true]) {
  test(`the run record keeps every query's usage, the pre-run check first, while it runs and once it ${fails ? "failed" : "succeeded"}`, async () => {
    const d = deps();
    let live = null as Awaited<ReturnType<typeof loadRunUsage>>;
    d.triage = async (input: string) => {
      currentMeter()!.addQuery(usageOf("Verifying the app", "before", 0.001));
      return { ok: true as const, name: input, slug: input.toLowerCase(), website: null, docsUrlGuess: null, costUsd: 0.001 };
    };
    d.execute = (async (record: RunRecord) => {
      const m = currentMeter()!;
      m.grant(1);
      m.record("search", 0.2);
      m.addQuery(usageOf("Searcher: app", "research", 0.2));
      live = await loadRunUsage(record.runId);
      m.record("write", 0.3);
      m.addQuery(usageOf("Writer", "writing", 0.3));
      if (fails) throw new Error("boom");
      return guide(record.slug);
    }) as unknown as RunDeps["execute"];
    const r = await runGuide(fails ? "Usagefail" : "Usageok", { visitor: "v1", deps: d });
    assert.ok(r.ok && r.mode === "started");
    const out = await r.finished;
    assert.equal(out.ok, !fails);
    // While it ran: the queries that had ended so far.
    assert.ok(live);
    assert.equal(live!.status, "running");
    assert.deepEqual(live!.usage.queries.map((q) => q.step), ["Verifying the app", "Searcher: app"]);
    // Once it ended: saved on the record, read back from disk.
    const saved = await loadRun(r.runId);
    assert.deepEqual(saved?.usage?.queries.map((q) => [q.step, q.stage]), [["Verifying the app", "before"], ["Searcher: app", "research"], ["Writer", "writing"]]);
    const view = await loadRunUsage(r.runId);
    assert.equal(view?.status, fails ? "error" : "done");
    assert.equal(view?.totalUsd, 0.501, "the total includes the pre-run check");
    assert.equal(view?.provider, fails ? "Usagefail" : "Usageok");
    assert.equal(await loadRunUsage("no-such-run"), null);
  });
}

test("a misspelling of a library guide is asked about for free, before triage", async () => {
  calls.length = 0;
  const library = async () => [{ name: "Granola", slug: "granola" }];
  const r = await runGuide("gronola", { visitor: "v1", deps: deps({ library }) });
  assert.ok(!r.ok && r.httpStatus === 409);
  assert.equal(r.ask?.type, "did_you_mean");
  assert.equal(r.ask?.type === "did_you_mean" && r.ask.slug, "granola");
  assert.equal(triageCalls(), 0);
});

test("after 'No, research what I typed' the free spelling check is skipped and triage decides", async () => {
  calls.length = 0;
  const library = async () => [{ name: "Granola", slug: "granola" }];
  const r = await runGuide("gronola", { visitor: "v1", exact: true, deps: deps({ library }) });
  assert.ok(r.ok);
  await r.finished;
  assert.equal(triageCalls(), 1);
});

test("a name exactly on Composio's list is not taken for a misspelling of a library guide", async () => {
  calls.length = 0;
  // Zoho is on Composio's list and one letter from Zoom.
  const library = async () => [{ name: "Zoom", slug: "zoom" }];
  const r = await runGuide("Zoho", { visitor: "v1", deps: deps({ library }) });
  assert.ok(r.ok);
  await r.finished;
  assert.equal(triageCalls(), 1);
});

test("a question from triage reaches the visitor and starts no run", async () => {
  calls.length = 0;
  const notFound = async (): Promise<TriageResult> => ({ ok: false, message: "We could not find it.", costUsd: 0, ask: { type: "need_link", typed: "zorblax" } });
  const d = deps({ triage: notFound as unknown as RunDeps["triage"] });
  const r = await runGuide("zorblax", { visitor: "v1", deps: d });
  assert.ok(!r.ok && r.httpStatus === 409 && r.ask?.type === "need_link");
  assert.equal(calls.includes("execute"), false);
});
