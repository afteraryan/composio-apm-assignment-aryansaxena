// Run with: npm test. Offline tests of the spend record, the per-run meter, the visitor limit and the admin secret check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ledger, MAX_ENTRIES, type Entry } from "./ledger";
import { AuthSourceError, BudgetExceededError, RunMeter, withMeter } from "./meter";
import { VisitorLimits, clientIp, normalizeIp } from "./visitor";
import { ADMIN_COOKIE, MAX_FAILED_LOGINS, cookieTokenFor, isAdmin, loginBlocked, noteFailedLogin, resetLoginLimit, secretMatches } from "./admin";
import { cookieValue } from "./admin-request";
import { spendConfig, visitorNewGuidesLimit } from "./config";
import { modelUsageList, resetKeyWarning, stageOfPart, trackedQuery, type QueryFn } from "../agent/query";
import { oneShot } from "../agent/sdk";
import { z } from "zod";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "spend-test-"));
const cfg = (over: Partial<{ capUsd: number; runReserveUsd: number; alertUsd: number[] }> = {}) => () => ({
  capUsd: 10,
  runReserveUsd: 3,
  alertUsd: [25, 50],
  runMaxUsd: 3,
  searcherMaxUsd: 0.75,
  checksReserveUsd: 0.4,
  visitorNewGuidesPerDay: 3,
  runQueueMax: 10,
  runMaxMinutes: 25,
  visitorSearchesPerDay: 20,
  dailyNewGuides: 15,
  newGuidesBalanceMax: 40,
  triageMaxConcurrent: 2,
  ...over,
});
const sent: [string, string][] = [];
const ledgerIn = (dir: string, over: ConstructorParameters<typeof Ledger>[0] = {}) =>
  new Ledger({ dir, notify: async (t, m) => void sent.push([t, m]), enforce: () => true, config: cfg(), ...over });
const entry = (costUsd: number, kind: Entry["kind"] = "run"): Omit<Entry, "at"> => ({ kind, slug: "x", runId: null, costUsd, parts: null, outcome: "done", apiKeySource: "none", visitor: null, durationMs: 1 });
const run = (id: string) => ({ runId: id, slug: id, visitor: null });

test("reserve then settle: the reserve is replaced by the real cost, and the cap counts both", async () => {
  const l = ledgerIn(tmp());
  assert.deepEqual(await l.reserve(run("a")), { ok: true });
  assert.deepEqual(await l.reserve(run("b")), { ok: true });
  assert.deepEqual(await l.reserve(run("c")), { ok: true });
  assert.deepEqual(await l.reserve(run("d")), { ok: false, reason: "cap" }, "9 held + 3 would pass 10");
  await l.settle("a", { costUsd: 1.5, outcome: "done", apiKeySource: "none", durationMs: 1 });
  let s = await l.snapshot();
  assert.equal(s.totalUsd, 1.5);
  assert.equal(s.openReserveUsd, 6);
  assert.deepEqual(await l.reserve(run("d")), { ok: false, reason: "cap" }, "1.5 + 6 + 3 = 10.5");
  await l.settle("b", { costUsd: 0.5, outcome: "failed", apiKeySource: "none", durationMs: 1 });
  s = await l.snapshot();
  assert.equal(s.totalUsd, 2);
  assert.equal(s.openReserveUsd, 3);
  assert.deepEqual(await l.reserve(run("d")), { ok: true });
});

test("a failed run is settled at its real cost, and release frees a reserve without an entry", async () => {
  const l = ledgerIn(tmp());
  await l.reserve(run("a"));
  await l.reserve(run("b"));
  await l.settle("a", { costUsd: 0.7, outcome: "failed", apiKeySource: "ANTHROPIC_API_KEY", durationMs: 5 });
  await l.release("b");
  const s = await l.snapshot();
  assert.equal(s.totalUsd, 0.7);
  assert.equal(s.openReserveUsd, 0);
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0].outcome, "failed");
});

test("when not enforcing (local), the cap never refuses but the record is still written", async () => {
  const l = ledgerIn(tmp(), { enforce: () => false });
  for (const id of ["a", "b", "c", "d", "e"]) assert.deepEqual(await l.reserve(run(id)), { ok: true });
  assert.equal((await l.snapshot()).activeRuns, 5);
});

test("the cap alert is sent once, not on every refusal", async () => {
  sent.length = 0;
  const l = ledgerIn(tmp(), { config: cfg({ capUsd: 3 }) });
  await l.reserve(run("a"));
  assert.deepEqual(await l.reserve(run("b")), { ok: false, reason: "cap" });
  assert.deepEqual(await l.reserve(run("c")), { ok: false, reason: "cap" });
  assert.equal(sent.length, 1);
  assert.match(sent[0][1], /new runs are stopped/);
});

test("open reserves from an earlier process are settled at the reserve amount on first use", async () => {
  const dir = tmp();
  const before = ledgerIn(dir, { bootId: "boot-1" });
  await before.reserve(run("a"));
  const after = ledgerIn(dir, { bootId: "boot-2" });
  const s = await after.snapshot();
  assert.equal(s.activeRuns, 0);
  assert.equal(s.totalUsd, 3);
  assert.equal(s.entries[0].outcome, "interrupted");
  assert.equal(s.entries[0].costUsd, 3);
  // and it is not settled twice
  assert.equal((await after.snapshot()).totalUsd, 3);
});

test("threshold alerts fire once per period, survive a restart, and start again after a reset", async () => {
  sent.length = 0;
  const dir = tmp();
  const l = ledgerIn(dir, { config: cfg({ capUsd: 60, alertUsd: [25, 50] }) });
  await l.record(entry(20));
  assert.equal(sent.length, 0);
  await l.record(entry(5.12));
  assert.equal(sent.length, 1);
  assert.match(sent[0][1], /^OAuth guides server: estimated spend reached \$25\.12 of the \$60 limit\. 2 runs so far\.$/);
  await l.record(entry(1));
  assert.equal(sent.length, 1, "no second alert for the same threshold");
  const restarted = ledgerIn(dir, { bootId: "other", config: cfg({ capUsd: 60, alertUsd: [25, 50] }) });
  await restarted.record(entry(1));
  assert.equal(sent.length, 1, "a restart does not resend");
  await restarted.record(entry(30));
  assert.equal(sent.length, 2, "the second threshold fires");
  await restarted.reset();
  assert.equal((await restarted.snapshot()).totalUsd, 0);
  await restarted.record(entry(26));
  assert.equal(sent.length, 3, "after a reset the first threshold can fire again");
});

test("one big entry that passes two thresholds sends both alerts", async () => {
  sent.length = 0;
  const l = ledgerIn(tmp(), { config: cfg({ capUsd: 100, alertUsd: [25, 50] }) });
  await l.record(entry(60));
  assert.equal(sent.length, 2);
});

test("a failing alert sender never breaks the record", async () => {
  const l = ledgerIn(tmp(), { notify: async () => { throw new Error("network down"); }, config: cfg({ alertUsd: [1] }) });
  await l.record(entry(2));
  assert.equal((await l.snapshot()).totalUsd, 2);
});

test("the record stays bounded: old entries fold into a count and a total", async () => {
  const l = ledgerIn(tmp(), { config: cfg({ alertUsd: [] }) });
  for (let i = 0; i < MAX_ENTRIES + 5; i++) await l.record(entry(0.5, "triage"));
  const s = await l.snapshot();
  assert.equal(s.entries.length, MAX_ENTRIES);
  assert.equal(s.older.count, 5);
  assert.equal(s.older.usd, 2.5);
  assert.equal(s.totalUsd, (MAX_ENTRIES + 5) * 0.5);
});

test("many changes at once are serialised and none is lost", async () => {
  const l = ledgerIn(tmp(), { config: cfg({ alertUsd: [] }) });
  await Promise.all(Array.from({ length: 40 }, () => l.record(entry(0.25, "other"))));
  assert.equal((await l.snapshot()).totalUsd, 10);
});

test("searcher grant: the smaller of its own budget and SEARCHER_MAX_USD, and never more than the run has left", () => {
  const m = new RunMeter(3.5);
  assert.equal(m.grant(1.25, { maxUsd: 0.75 }), 0.75);
  assert.equal(m.grant(0.5, { maxUsd: 0.75 }), 0.5, "its own smaller budget wins");
  m.record("search", 3.2);
  assert.equal(m.grant(1.25, { maxUsd: 0.75 }), 0.3, "only 0.30 is left in the run");
  m.record("search", 0.3);
  assert.throws(() => m.grant(1.25, { maxUsd: 0.75 }), BudgetExceededError);
  assert.throws(() => m.assertOk(), BudgetExceededError);
});

test("writer grant: what is left minus the checks reserve, or all that is left when that would be under $0.30", () => {
  const m = new RunMeter(3.5);
  m.record("search", 1.5);
  assert.equal(m.grant(3, { keepUsd: 0.4 }), 1.6, "2.00 left, 0.40 kept for the checks");
  const low = new RunMeter(3.5);
  low.record("search", 3.0);
  assert.equal(low.grant(3, { keepUsd: 0.4 }), 0.5, "0.10 would be left for the writer, so it gets all 0.50");
  const ok = new RunMeter(3.5);
  ok.record("search", 2.7);
  assert.equal(ok.grant(3, { keepUsd: 0.4 }), 0.4);
  assert.equal(new RunMeter(3.5).grant(1, { keepUsd: 0.4 }), 1, "its own smaller budget wins");
});

test("queries that run side by side share what is left through share", () => {
  const m = new RunMeter(0.3);
  const grants = [1, 2, 3].map(() => m.grant(0.25, { share: 1 / 3 }));
  assert.deepEqual(grants, [0.1, 0.1, 0.1]);
});

test("locally there is no run cap, so the agents keep their own budgets exactly", () => {
  const m = new RunMeter(Infinity);
  assert.equal(m.capped, false);
  assert.equal(m.grant(1.25, { maxUsd: 0.75 }), 1.25);
  assert.equal(m.grant(3, { keepUsd: 0.4 }), 3);
  assert.equal(m.grant(0.25, { share: 0.2 }), 0.25);
  m.record("search", 100);
  assert.equal(m.grant(3), 3);
});

test("settings: run cap $3.50 on the server, none locally unless RUN_MAX_USD is set; reserve $3.50; searcher $0.75", () => {
  const names = ["RUN_MAX_USD", "SPEND_RUN_RESERVE_USD", "SEARCHER_MAX_USD", "CHECKS_RESERVE_USD", "DAILY_NEW_GUIDES", "VISITOR_SEARCHES_PER_DAY", "TRIAGE_MAX_CONCURRENT", "GUIDE_DEPLOYED"];
  const keep = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    for (const k of names) delete process.env[k];
    const local = spendConfig();
    assert.equal(local.runMaxUsd, Infinity);
    assert.equal(local.runReserveUsd, 3.5);
    assert.equal(local.searcherMaxUsd, 0.75);
    assert.equal(local.checksReserveUsd, 0.8);
    assert.equal(local.dailyNewGuides, 15);
    assert.equal(local.visitorSearchesPerDay, 20);
    assert.equal(local.triageMaxConcurrent, 2);
    process.env.RUN_MAX_USD = "2";
    assert.equal(spendConfig().runMaxUsd, 2);
    delete process.env.RUN_MAX_USD;
    process.env.GUIDE_DEPLOYED = "1";
    assert.equal(spendConfig().runMaxUsd, 3.5);
  } finally {
    for (const k of names) keep[k] === undefined ? delete process.env[k] : (process.env[k] = keep[k]);
  }
});

const fake = (msgs: unknown[], seen?: { budget?: number }): QueryFn =>
  async function* ({ options }) {
    if (seen) seen.budget = options.maxBudgetUsd;
    for (const m of msgs) yield m as SDKMessage;
  };
const init = (apiKeySource: string) => ({ type: "system", subtype: "init", apiKeySource });
const result = (cost: number) => ({ type: "result", subtype: "success", total_cost_usd: cost });
const drain = async (it: AsyncIterable<unknown>) => {
  for await (const _ of it) void _;
};

test("trackedQuery gives the query the smaller of its own budget and what the run has left, and records the result cost", async () => {
  const m = new RunMeter(0.5);
  const seen: { budget?: number } = {};
  await withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 3 }, part: "write", step: "Test" }, fake([init("none"), result(0.2)], seen))));
  assert.equal(seen.budget, 0.5);
  assert.equal(m.spentUsd, 0.2);
  assert.equal(m.apiKeySource, "none");
});

test("trackedQuery charges a query that ended without a result at its budget, and a query that never started at nothing", async () => {
  const m = new RunMeter(3);
  const boom: QueryFn = async function* () {
    yield init("none") as unknown as SDKMessage;
    throw new Error("process died");
  };
  await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "search", step: "Test" }, boom))));
  assert.equal(m.spentUsd, 1);
  assert.equal(m.unmeasured, 1);
  const never: QueryFn = async function* () {
    throw new Error("could not start");
  };
  await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "search", step: "Test" }, never))));
  assert.equal(m.spentUsd, 1);
});

const usageResult = (cost: number, modelUsage: Record<string, Record<string, number>>, extra: Record<string, unknown> = {}) => ({ type: "result", subtype: "success", total_cost_usd: cost, modelUsage, ...extra });
const sonnet = { inputTokens: 10, outputTokens: 3082, cacheReadInputTokens: 78232, cacheCreationInputTokens: 20440, webSearchRequests: 0, costUSD: 0.1204, contextWindow: 200000 };
const haiku = { inputTokens: 1500, outputTokens: 40, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 2, costUSD: 0.0215 };

test("modelUsageList keeps every model the SDK reports, and stageOfPart maps each part to its stage", () => {
  assert.deepEqual(modelUsageList({ "claude-sonnet-5-5": sonnet, "claude-haiku-5-5": haiku }), [
    { model: "claude-sonnet-5-5", inputTokens: 10, outputTokens: 3082, cacheReadTokens: 78232, cacheWriteTokens: 20440, webSearches: 0, costUsd: 0.1204 },
    { model: "claude-haiku-5-5", inputTokens: 1500, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 2, costUsd: 0.0215 },
  ]);
  assert.deepEqual(modelUsageList({ m: { outputTokens: 5 } })[0], { model: "m", inputTokens: 0, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, costUsd: 0 });
  assert.deepEqual(modelUsageList(undefined), []);
  assert.deepEqual((["search", "write", "check", "correct", "other"] as const).map(stageOfPart), ["research", "writing", "checking", "checking", "walkthrough"]);
});

test("trackedQuery keeps a measured query's step, stage, times and tokens per model on the meter", async () => {
  const m = new RunMeter(3);
  const before = Date.now();
  await withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "search", step: "Searcher: app" }, fake([init("none"), usageResult(0.1419, { "claude-sonnet-5-5": sonnet, "claude-haiku-5-5": haiku })]))));
  assert.equal(m.queries.length, 1);
  const q = m.queries[0];
  assert.equal(q.step, "Searcher: app");
  assert.equal(q.stage, "research", "the stage follows the part when none is given");
  assert.equal(q.measured, true);
  assert.equal(q.costUsd, 0.1419);
  assert.deepEqual(q.models.map((x) => [x.model, x.outputTokens, x.webSearches]), [["claude-sonnet-5-5", 3082, 0], ["claude-haiku-5-5", 40, 2]]);
  assert.ok(Date.parse(q.startedAt) >= before - 1 && Date.parse(q.endedAt) >= Date.parse(q.startedAt));
  assert.equal(q.durationMs, Date.parse(q.endedAt) - Date.parse(q.startedAt));
  // An explicit stage wins over the part.
  await withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "other", step: "Verifying the app", stage: "before" }, fake([init("none"), usageResult(0.001, {})]))));
  assert.deepEqual([m.queries[1].step, m.queries[1].stage, m.queries[1].models], ["Verifying the app", "before", []]);
});

test("trackedQuery keeps a query that ended without a result as unmeasured, at its budget and with no models", async () => {
  const m = new RunMeter(3);
  const boom: QueryFn = async function* () {
    yield init("none") as unknown as SDKMessage;
    throw new Error("process died");
  };
  await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 0.8 }, part: "write", step: "Writer" }, boom))));
  assert.equal(m.queries.length, 1);
  assert.deepEqual([m.queries[0].step, m.queries[0].stage, m.queries[0].measured, m.queries[0].costUsd, m.queries[0].models], ["Writer", "writing", false, 0.8, []]);
  // A query that never sent a message never started: nothing is kept.
  const never: QueryFn = async function* () {
    throw new Error("could not start");
  };
  await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Writer" }, never))));
  assert.equal(m.queries.length, 1);
});

test("trackedQuery keeps nothing for a query refused for its login, and nothing outside a run", async () => {
  process.env.GUIDE_DEPLOYED = "1";
  try {
    const m = new RunMeter(3);
    await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Writer" }, fake([init("none"), usageResult(0.1, { x: sonnet })])))), AuthSourceError);
    assert.equal(m.queries.length, 0);
  } finally {
    delete process.env.GUIDE_DEPLOYED;
  }
  // Outside a run there is no meter; the query runs as before.
  await drain(trackedQuery({ prompt: "p", options: {}, part: "other", step: "Test" }, fake([init("none"), usageResult(0.1, { x: sonnet })])));
});

test("oneShot passes its step and stage through to the query's usage", async () => {
  const m = new RunMeter(3);
  const answer = fake([init("none"), usageResult(0.004, { "claude-haiku-5-5": haiku }, { structured_output: { ok: true } })]);
  const schema = z.object({ ok: z.boolean() });
  const r = await withMeter(m, () => oneShot(schema, "p", "s", { model: "haiku", maxBudgetUsd: 0.1, timeoutMs: 5000, step: "Verifying the app", stage: "before" }, answer));
  assert.deepEqual(r.data, { ok: true });
  await withMeter(m, () => oneShot(schema, "p", "s", { model: "haiku", maxBudgetUsd: 0.1, timeoutMs: 5000, step: "Answer check", part: "check" }, fake([init("none"), usageResult(0.002, {}, { structured_output: { ok: false } })])));
  assert.deepEqual(m.queries.map((q) => [q.step, q.stage]), [["Verifying the app", "before"], ["Answer check", "checking"]]);
  assert.equal(m.queries[0].models[0].model, "claude-haiku-5-5");
});

test("on the server a login other than the API key fails the run", async () => {
  process.env.GUIDE_DEPLOYED = "1";
  try {
    const m = new RunMeter(3);
    await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Test" }, fake([init("none"), result(0.1)])))), AuthSourceError);
    assert.ok(m.fatal instanceof AuthSourceError);
    assert.equal(m.spentUsd, 0, "a query refused for its login is recorded at zero, not at its full grant");
    assert.equal(m.unmeasured, 0);
    const ok = new RunMeter(3);
    await withMeter(ok, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Test" }, fake([init("ANTHROPIC_API_KEY"), result(0.1)]))));
    assert.equal(ok.apiKeySource, "ANTHROPIC_API_KEY");
  } finally {
    delete process.env.GUIDE_DEPLOYED;
  }
});

test("visitor limit: three new guides a day, then refused; a new day starts again; a restart keeps the count", async () => {
  const dir = tmp();
  let now = new Date("2026-12-10T10:00:00Z");
  const v = new VisitorLimits({ dir, now: () => now });
  const id = await v.idFor("203.0.113.7");
  for (let i = 0; i < 3; i++) assert.equal((await v.take(id, 3)).ok, true);
  assert.equal((await v.take(id, 3)).ok, false);
  const restarted = new VisitorLimits({ dir, now: () => now });
  assert.equal((await restarted.take(id, 3)).ok, false, "the count is on disk");
  await restarted.giveBack(id);
  assert.equal((await restarted.take(id, 3)).ok, true, "a returned slot can be used again");
  now = new Date("2026-12-11T00:00:01Z");
  const next = await restarted.idFor("203.0.113.7");
  assert.notEqual(next, id, "the hashed id changes every day");
  assert.equal((await restarted.take(next, 3)).ok, true);
});

test("the visitor id is a hash, stable within a day, and different for different visitors", async () => {
  const v = new VisitorLimits({ dir: tmp(), now: () => new Date("2026-12-10T10:00:00Z") });
  const a = await v.idFor("203.0.113.7");
  assert.equal(a, await v.idFor("203.0.113.7"));
  assert.notEqual(a, await v.idFor("203.0.113.8"));
  assert.ok(!a.includes("203"));
});

test("client address: X-Real-IP first, then the last X-Forwarded-For value (the one a visitor cannot choose)", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(clientIp(h({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9, 8.8.8.8" })), "1.2.3.4");
  assert.equal(clientIp(h({ "x-forwarded-for": "6.6.6.6, 5.5.5.5" })), "5.5.5.5");
  assert.equal(clientIp(h({})), "unknown");
});

test("the admin secret check accepts only the exact secret and refuses everything when none is set", () => {
  const secret = randomBytes(24).toString("hex");
  const almost = secret.slice(0, -1);
  const other = randomBytes(24).toString("hex");
  assert.equal(secretMatches(secret, secret), true);
  assert.equal(secretMatches(almost, secret), false);
  assert.equal(secretMatches(secret + "!", secret), false);
  assert.equal(secretMatches("", secret), false);
  assert.equal(secretMatches(null, secret), false);
  assert.equal(secretMatches(other, undefined), false);
  assert.equal(secretMatches("", ""), false);
});

test("on the server a query that sends an answer before the init message fails closed, at zero cost", async () => {
  process.env.GUIDE_DEPLOYED = "1";
  try {
    for (const first of [{ type: "assistant", message: { content: [] } }, result(0.3)]) {
      const m = new RunMeter(3);
      await assert.rejects(withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Test" }, fake([first, init("ANTHROPIC_API_KEY")])))), AuthSourceError);
      assert.ok(m.fatal instanceof AuthSourceError);
    }
    const m = new RunMeter(3);
    await withMeter(m, () => drain(trackedQuery({ prompt: "p", options: { maxBudgetUsd: 1 }, part: "write", step: "Test" }, fake([{ type: "stream_event" }, init("ANTHROPIC_API_KEY"), result(0.1)]))));
    assert.equal(m.spentUsd, 0.1, "a stream event before init is not an answer");
  } finally {
    delete process.env.GUIDE_DEPLOYED;
  }
});

test("locally, an API key in the environment is warned about once per process, from trackedQuery", async () => {
  const before = process.env.ANTHROPIC_API_KEY;
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => void warnings.push(a.join(" "));
  try {
    delete process.env.GUIDE_DEPLOYED;
    process.env.ANTHROPIC_API_KEY = randomBytes(16).toString("hex");
    resetKeyWarning();
    await drain(trackedQuery({ prompt: "p", options: {}, part: "other", step: "Test" }, fake([init("ANTHROPIC_API_KEY"), result(0)])));
    await drain(trackedQuery({ prompt: "p", options: {}, part: "other", step: "Test" }, fake([init("ANTHROPIC_API_KEY"), result(0)])));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /billing the API credit, NOT your Claude subscription/);
  } finally {
    console.warn = warn;
    before === undefined ? delete process.env.ANTHROPIC_API_KEY : (process.env.ANTHROPIC_API_KEY = before);
    resetKeyWarning();
  }
});

test("IPv6 addresses count as one visitor per /64, and an IPv4-mapped IPv6 address is the IPv4 address", async () => {
  assert.equal(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(normalizeIp("2001:DB8:1:2::1"), "2001:db8:1:2::/64");
  assert.equal(normalizeIp("2001:db8:1:3::1"), "2001:db8:1:3::/64");
  assert.equal(normalizeIp("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeIp("::ffff:cb00:7107"), "203.0.113.7");
  assert.equal(normalizeIp("203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeIp("unknown"), "unknown");
  const v = new VisitorLimits({ dir: tmp(), now: () => new Date("2026-12-10T10:00:00Z") });
  assert.equal(await v.idFor("2001:db8:1:2:1111:2222:3333:4444"), await v.idFor("2001:db8:1:2:9999::5"));
  assert.notEqual(await v.idFor("2001:db8:1:2::1"), await v.idFor("2001:db8:1:3::1"));
  assert.equal(await v.idFor("::ffff:203.0.113.7"), await v.idFor("203.0.113.7"));
});

const bal = (perDay: number, max: number) => ({ perDay, max });
const readFile = (dir: string) => JSON.parse(readFileSync(path.join(dir, "visitors.json"), "utf8")) as Record<string, unknown>;

test("the server balance is persisted, applies to every visitor, and a returned slot adds one back", async () => {
  const dir = tmp();
  const now = new Date("2026-12-10T10:00:00Z");
  const s = bal(2, 40);
  const v = new VisitorLimits({ dir, now: () => now });
  assert.deepEqual(await v.take("a", 3, s), { ok: true, used: 1, left: 1 }, "a fresh install starts with one day's allowance");
  assert.equal((await v.take("b", 3, s)).ok, true);
  assert.deepEqual(await v.take("c", 3, s), { ok: false, used: 0, reason: "daily" }, "refused at zero");
  const restarted = new VisitorLimits({ dir, now: () => now });
  assert.equal((await restarted.take("c", 3, s)).ok, false, "the balance is on disk");
  await restarted.giveBack("a", s);
  assert.equal((await restarted.take("c", 3, s)).ok, true, "a returned slot frees one place");
  assert.deepEqual(await restarted.take("c", 1, bal(99, 99)), { ok: false, used: 1, reason: "visitor" }, "the visitor limit is checked first");
});

test("unused balance carries over, a new day adds the daily amount, and the balance is capped at the maximum", async () => {
  const dir = tmp();
  let now = new Date("2026-12-10T10:00:00Z");
  const s = bal(15, 40);
  const v = new VisitorLimits({ dir, now: () => now });
  assert.equal((await v.take("z", 3, s)).ok, true);
  await v.giveBack("z", s);
  assert.equal(await v.balance(s), 15, "day 1: nothing used (the file is written on the first take)");
  now = new Date("2026-12-11T00:00:01Z");
  assert.equal(await v.balance(s), 30, "day 2 starts with 30");
  for (let i = 0; i < 5; i++) assert.equal((await v.take(`v${i}`, 3, s)).ok, true);
  assert.equal(await v.balance(s), 25, "day 2 used 5");
  now = new Date("2026-12-12T00:00:01Z");
  assert.equal(await v.balance(s), 40, "day 3: 25 + 15 capped at 40");
  assert.deepEqual(readFile(dir).balanceDay, "2026-12-11", "reading for display writes nothing");
  assert.deepEqual(await v.take("w", 3, s), { ok: true, used: 1, left: 39 });
  assert.equal(readFile(dir).balanceDay, "2026-12-12");
  assert.equal(readFile(dir).balance, 39);
});

test("several missed days each add their daily amount, then the cap applies", async () => {
  const dir = tmp();
  let now = new Date("2026-12-01T10:00:00Z");
  const s = bal(5, 40);
  const v = new VisitorLimits({ dir, now: () => now });
  assert.equal((await v.take("a", 3, s)).ok, true);
  assert.equal(await v.balance(s), 4);
  now = new Date("2026-12-04T09:00:00Z");
  assert.equal(await v.balance(s), 19, "3 missed days add 15");
  assert.deepEqual(await v.take("a", 3, s), { ok: true, used: 1, left: 18 }, "the visitor's own count restarted");
  now = new Date("2027-02-01T09:00:00Z");
  assert.equal(await v.balance(s), 40, "a long gap is capped");
});

test("giving a slot back never goes above the maximum", async () => {
  const dir = tmp();
  const now = new Date("2026-12-10T10:00:00Z");
  const s = bal(3, 3);
  const v = new VisitorLimits({ dir, now: () => now });
  assert.equal((await v.take("a", 3, s)).ok, true);
  await v.giveBack("a", s);
  await v.giveBack("a", s);
  assert.equal(await v.balance(s), 3);
});

test("a maximum below the daily amount is treated as equal to the daily amount", async () => {
  assert.equal(await new VisitorLimits({ dir: tmp(), now: () => new Date("2026-12-10T10:00:00Z") }).balance(bal(15, 5)), 15);
  const old = { ...process.env };
  try {
    process.env.DAILY_NEW_GUIDES = "15";
    process.env.NEW_GUIDES_BALANCE_MAX = "5";
    assert.equal(spendConfig().newGuidesBalanceMax, 15);
    delete process.env.NEW_GUIDES_BALANCE_MAX;
    assert.equal(spendConfig().newGuidesBalanceMax, 40);
  } finally {
    if (old.DAILY_NEW_GUIDES === undefined) delete process.env.DAILY_NEW_GUIDES;
    else process.env.DAILY_NEW_GUIDES = old.DAILY_NEW_GUIDES;
    if (old.NEW_GUIDES_BALANCE_MAX === undefined) delete process.env.NEW_GUIDES_BALANCE_MAX;
    else process.env.NEW_GUIDES_BALANCE_MAX = old.NEW_GUIDES_BALANCE_MAX;
  }
});

test("without a server balance (admin runs and visitor-only calls) nothing is taken from it", async () => {
  const dir = tmp();
  const v = new VisitorLimits({ dir, now: () => new Date("2026-12-10T10:00:00Z") });
  for (let i = 0; i < 3; i++) assert.equal((await v.take("a", 5)).ok, true);
  assert.equal(await v.balance(bal(15, 40)), 15);
});

test("the per-visitor limits do not carry over: new guides and searches restart each day", async () => {
  const dir = tmp();
  let now = new Date("2026-12-10T10:00:00Z");
  const s = bal(15, 40);
  const v = new VisitorLimits({ dir, now: () => now });
  for (let i = 0; i < 3; i++) assert.equal((await v.take("a", 3, s)).ok, true);
  assert.deepEqual(await v.take("a", 3, s), { ok: false, used: 3, reason: "visitor" });
  for (let i = 0; i < 2; i++) assert.equal((await v.takeSearch("a", 2)).ok, true);
  assert.equal((await v.takeSearch("a", 2)).ok, false);
  now = new Date("2026-12-11T00:00:01Z");
  assert.deepEqual(await v.take("a", 3, s), { ok: true, used: 1, left: 12 + 15 - 1 });
  assert.equal((await v.takeSearch("a", 2)).used, 1, "searches restart too");
});

test("a file in the old shape (a per-day count) is read, then converted to a balance of today's allowance minus what was used", async () => {
  // The old code wrote exactly this: { day, counts, searches?, newRuns } with JSON.stringify.
  const dir = tmp();
  const today = "2026-12-10";
  writeFileSync(path.join(dir, "visitors.json"), JSON.stringify({ day: today, counts: { a: 2, b: 1 }, searches: { a: 4 }, newRuns: 4 }), "utf8");
  const s = bal(15, 40);
  const v = new VisitorLimits({ dir, now: () => new Date(`${today}T10:00:00Z`) });
  assert.equal(await v.balance(s), 11, "reading converts in memory");
  assert.equal(readFile(dir).newRuns, 4, "and writes nothing");
  assert.deepEqual(await v.take("a", 3, s), { ok: true, used: 3, left: 10 }, "visitor counts from the old file are kept");
  const after = readFile(dir);
  assert.equal(after.balance, 10);
  assert.equal(after.balanceDay, today);
  assert.equal("newRuns" in after, false);
  assert.deepEqual(after.searches, { a: 4 });
  // old file from an earlier day: nothing was used today
  const dir2 = tmp();
  writeFileSync(path.join(dir2, "visitors.json"), JSON.stringify({ day: "2026-12-09", counts: { a: 3 }, newRuns: 15 }), "utf8");
  assert.equal(await new VisitorLimits({ dir: dir2, now: () => new Date(`${today}T10:00:00Z`) }).balance(s), 15);
  // old file that used more than the allowance: not below zero
  const dir3 = tmp();
  writeFileSync(path.join(dir3, "visitors.json"), JSON.stringify({ day: today, counts: {}, newRuns: 99 }), "utf8");
  assert.equal(await new VisitorLimits({ dir: dir3, now: () => new Date(`${today}T10:00:00Z`) }).balance(s), 0);
  // a search before any server take keeps the old count so the later conversion still sees it
  const dir4 = tmp();
  writeFileSync(path.join(dir4, "visitors.json"), JSON.stringify({ day: today, counts: {}, newRuns: 6 }), "utf8");
  const v4 = new VisitorLimits({ dir: dir4, now: () => new Date(`${today}T10:00:00Z`) });
  await v4.takeSearch("a", 2);
  assert.equal(await v4.balance(s), 9);
});

test("searches are counted per visitor per day, apart from new guides", async () => {
  const dir = tmp();
  let now = new Date("2026-12-10T10:00:00Z");
  const v = new VisitorLimits({ dir, now: () => now });
  for (let i = 0; i < 2; i++) assert.equal((await v.takeSearch("a", 2)).ok, true);
  assert.equal((await v.takeSearch("a", 2)).ok, false);
  assert.equal((await v.takeSearch("b", 2)).ok, true);
  assert.equal((await new VisitorLimits({ dir, now: () => now }).takeSearch("a", 2)).ok, false, "kept on disk, in the same file as new guides");
  assert.equal((await v.take("a", 1)).ok, true);
  now = new Date("2026-12-11T00:00:01Z");
  assert.equal((await v.takeSearch("a", 2)).ok, true);
});

test("atCap is read-only: true when settled spend plus open reserves is at or over the cap, and it reserves nothing", async () => {
  const l = ledgerIn(tmp(), { config: cfg({ capUsd: 5, runReserveUsd: 3 }) });
  assert.equal(await l.atCap(), false);
  await l.reserve(run("a"));
  assert.equal(await l.atCap(), false, "3 held of 5");
  await l.record(entry(2, "triage"));
  assert.equal(await l.atCap(), true, "3 held + 2 spent is at the cap");
  assert.equal((await l.snapshot()).activeRuns, 1, "nothing was reserved by asking");
  const local = ledgerIn(tmp(), { enforce: () => false, config: cfg({ capUsd: 0 }) });
  assert.equal(await local.atCap(), false, "never at the cap locally");
});

const withEnv = (vars: Record<string, string | undefined>, fn: () => void) => {
  const keep = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (o: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(o)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  };
  try {
    set(vars);
    fn();
  } finally {
    set(keep);
  }
};

test("the admin cookie holds a keyed hash of the secret, never the secret, and only it opens the page", () => {
  const secret = randomBytes(24).toString("hex");
  withEnv({ ADMIN_SECRET: secret, GUIDE_DEPLOYED: "1" }, () => {
    const token = cookieTokenFor(secret);
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.ok(!token.includes(secret));
    assert.equal(isAdmin({ cookie: token }, { openLocally: true }), true);
    assert.equal(isAdmin({ cookie: secret }, { openLocally: true }), false, "the secret itself is not a valid cookie");
    assert.equal(isAdmin({ cookie: randomBytes(32).toString("hex") }, { openLocally: true }), false);
    assert.equal(isAdmin({ header: secret }, { openLocally: true }), true, "the header still works for API calls");
    assert.equal(isAdmin({}, { openLocally: true }), false);
    assert.equal(cookieValue(`a=1; ${ADMIN_COOKIE}=${token}; b=2`, ADMIN_COOKIE), token);
  });
  withEnv({ ADMIN_SECRET: secret, GUIDE_DEPLOYED: undefined }, () => assert.equal(isAdmin({}, { openLocally: true }), true, "locally the page is open"));
});

test("an admin secret shorter than 24 characters turns admin off entirely, with a warning", () => {
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => void warnings.push(a.join(" "));
  try {
    const short = randomBytes(4).toString("hex");
    withEnv({ ADMIN_SECRET: short, GUIDE_DEPLOYED: "1" }, () => {
      assert.equal(isAdmin({ header: short }), false);
      assert.equal(isAdmin({ cookie: cookieTokenFor(short) }), false);
    });
    assert.ok(warnings.some((w) => /shorter than 24 characters/.test(w)));
  } finally {
    console.warn = warn;
  }
});

test("wrong passwords are limited: after ten in ten minutes the login is blocked until they age out", () => {
  resetLoginLimit();
  const t0 = 1_000_000;
  for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) noteFailedLogin(t0 + i);
  assert.equal(loginBlocked(t0 + 1000), false);
  noteFailedLogin(t0 + 10);
  assert.equal(loginBlocked(t0 + 1000), true);
  assert.equal(loginBlocked(t0 + 11 * 60_000), false, "outside the window");
  resetLoginLimit();
});

test("the visitor limit on new guides is off unless a positive number is set", () => {
  for (const v of [undefined, "", "  ", "0", "off", "abc", "-2"]) assert.equal(visitorNewGuidesLimit(v), Infinity, String(v));
  assert.equal(visitorNewGuidesLimit("3"), 3);
});

test("with no visitor limit nothing is counted for the visitor, and a returned slot goes back to the server balance only", async () => {
  const v = new VisitorLimits({ dir: tmp(), now: () => new Date("2026-12-10T10:00:00Z") });
  const server = { perDay: 15, max: 40 };
  for (let i = 0; i < 5; i++) assert.equal((await v.take("a", Infinity, server)).ok, true);
  assert.equal(await v.balance(server), 10);
  await v.giveBack("a", server, false);
  assert.equal(await v.balance(server), 11);
});

// ---- reserves of waiting runs ----

const waiting = (id: string, slot?: { id: string; counted: boolean }) => ({ runId: id, slug: id, visitor: null, queued: true, slot });

test("the reserves of waiting runs do not make atCap true; the reserves of started runs do", async () => {
  const l = ledgerIn(tmp(), { config: cfg({ capUsd: 9, runReserveUsd: 3 }) });
  await l.reserve(waiting("a"));
  await l.reserve(waiting("b"));
  await l.reserve(waiting("c"));
  assert.equal(await l.atCap(), false, "9 held by waiting runs, nothing spent");
  await l.markStarted("a");
  await l.markStarted("b");
  assert.equal(await l.atCap(), false, "6 held by started runs");
  await l.markStarted("c");
  assert.equal(await l.atCap(), true, "9 held by started runs is the cap");
});

test("a request refused only because of waiting reserves is not the spending limit: no alert and no latch; the real cap still refuses, alerts once and latches", async () => {
  sent.length = 0;
  const l = ledgerIn(tmp(), { config: cfg({ capUsd: 9, runReserveUsd: 3 }) });
  await l.reserve(waiting("a"));
  await l.markStarted("a");
  await l.reserve(waiting("b"));
  await l.reserve(waiting("c"));
  assert.deepEqual(await l.reserve(waiting("d")), { ok: false, reason: "waiting" }, "6 held by waiting runs and 3 by a started one would pass 9, but started + this fits");
  assert.equal(sent.length, 0, "no spending limit alert");
  assert.equal((await l.snapshot()).capAlertSent, false, "not latched");
  assert.equal((await l.snapshot()).openReserveUsd, 9, "settled spend plus all open reserves never passes the cap");
  // Now the real limit: settled spend plus started reserves plus this one passes the cap.
  await l.record(entry(7, "other"));
  assert.deepEqual(await l.reserve(waiting("e")), { ok: false, reason: "cap" });
  assert.deepEqual(await l.reserve(waiting("f")), { ok: false, reason: "cap" });
  assert.equal(sent.length, 1, "alerted once");
  assert.match(sent[0][0], /Spending limit reached/);
  assert.equal((await l.snapshot()).capAlertSent, true);
});

test("a restart settles a waiting reserve at zero and gives its slots back once; a started reserve gives nothing back", async () => {
  const dir = tmp();
  const before = ledgerIn(dir, { bootId: "boot-1" });
  await before.reserve(waiting("w", { id: "v1", counted: true }));
  await before.reserve(waiting("s", { id: "v2", counted: true }));
  await before.markStarted("s");
  const given: { id: string; counted: boolean }[] = [];
  const after = ledgerIn(dir, { bootId: "boot-2", giveBackSlot: async (slot) => void given.push(slot) });
  const snap = await after.snapshot();
  assert.deepEqual(given, [{ id: "v1", counted: true }]);
  assert.equal(snap.entries.find((e) => e.runId === "w")!.costUsd, 0);
  assert.equal(snap.entries.find((e) => e.runId === "s")!.costUsd, 3);
  await after.snapshot();
  await after.record(entry(0.1, "other"));
  assert.equal(given.length, 1, "given back once only");
});
