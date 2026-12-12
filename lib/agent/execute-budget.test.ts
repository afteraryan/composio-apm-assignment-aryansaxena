// Run with: npm test. Drives execute() from the moment the writer has produced a guide, with every model call, network
// call and disk write of its steps replaced. No model is called. It tests what happens when the run's budget or login ends
// the checks.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Stages } from "./run";
import type { AgentGuide, Guide, RunEvent, RunRecord } from "../guide/schema";
import { noLook } from "../guide/console-look";
import { answerFromGuide } from "../guide/answer-fixture";
import { AuthSourceError, BudgetExceededError, RunMeter, withMeter } from "../spend/meter";

// lib/guide/store.ts reads GUIDES_DATA_DIR once, when it is first imported (see run-order.test.ts).
process.env.GUIDES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "execute-budget-"));
let execute: typeof import("./run").execute;
let CHECKS_SKIPPED_MSG: string;
let FindingsStore: typeof import("./findings").FindingsStore;
let mapClaims: typeof import("./verify").mapClaims;
let summarizeChecks: typeof import("./checker").summarizeChecks;
before(async () => {
  ({ execute, CHECKS_SKIPPED_MSG } = await import("./run"));
  ({ FindingsStore } = await import("./findings"));
  ({ mapClaims } = await import("./verify"));
  ({ summarizeChecks } = await import("./checker"));
});

// A real saved guide is the fixture: its claims are turned back into what the writer hands in (no sources, no quotes).
const fixture = (): { saved: Guide; written: AgentGuide } => {
  const saved = JSON.parse(readFileSync(path.join(process.cwd(), "data", "guides", "slack.json"), "utf8")) as Guide;
  const stored = mapClaims(saved, (c) => ({ text: c.text, sourceUrl: null, quote: null, endpointUrl: null })) as Guide;
  const written = answerFromGuide(stored);
  return { saved, written };
};

const noRepair = { betterQuote: 0, split: 0, unverified: 0, setUnknown: 0, corrected: 0, removed: [], proven: 0, problem: null, costUsd: 0 };

function setup(over: Partial<Stages> = {}) {
  const { saved, written } = fixture();
  const events: RunEvent[] = [];
  const log: string[] = [];
  const savedGuides: Guide[] = [];
  const record = { runId: "execute-test-1", slug: "slack", input: "slack", providerName: "Slack", status: "running", startedAt: "", finishedAt: null, events, error: null } as RunRecord;
  const stages: Partial<Stages> = {
    checkComposio: (async () => ({ answer: saved.composio, toolkitText: null, providerLinks: [], redirectUri: null, relatedToolkits: [] })) as unknown as Stages["checkComposio"],
    runSearch: (async (ctx) => ({ store: new FindingsStore(ctx), problem: null, costUsd: 0.5, turns: 5, durationMs: 1, stopReason: "success", sendBacks: 0, searchers: [] })) as Stages["runSearch"],
    runWriter: (async () => ({ guide: written, problem: null, costUsd: 0.8, turns: 4, durationMs: 1, stopReason: "success" })) as Stages["runWriter"],
    runChecker: (async (_c, claims) => {
      log.push("checker");
      return { ...summarizeChecks(claims), costUsd: 0.1 };
    }) as Stages["runChecker"],
    repairClaims: (async () => {
      log.push("repair");
      return noRepair;
    }) as Stages["repairClaims"],
    checkAnswers: (async () => {
      log.push("answers");
      return { downgraded: [], weak: 0, problem: null, costUsd: 0.01 };
    }) as Stages["checkAnswers"],
    checkText: (async (g) => {
      log.push("text");
      return { guide: g, added: [], checked: 0, problem: null, costUsd: 0.01 };
    }) as Stages["checkText"],
    fetchLogo: (async () => null) as Stages["fetchLogo"],
    savedRegistration: async () => null,
    lookAtConsole: async () => ({ look: noLook("Not opened in tests."), image: null }),
    readGuide: (async () => null) as Stages["readGuide"],
    saveGuide: (async (g) => void savedGuides.push(g)) as Stages["saveGuide"],
    walkthrough: null,
    ...over,
  };
  const emit = (kind: RunEvent["kind"], message: string) => void events.push({ seq: events.length + 1, at: "", elapsedMs: 0, kind, message });
  const run = () => withMeter(new RunMeter(3.5, "test"), () => execute(record, emit, { name: "Slack", website: null, consoleUrlGuess: null, typed: "slack" }, stages));
  return { run, log, savedGuides, events, written };
}

test("the budget runs out in the checker: the run still succeeds and the guide is saved with a plain note that checks were skipped", async () => {
  const t = setup({
    runChecker: (async () => {
      throw new BudgetExceededError();
    }) as Stages["runChecker"],
  });
  const g = await t.run();
  assert.equal(t.savedGuides.length, 1, "the guide was saved");
  assert.equal(t.savedGuides[0], g);
  assert.equal(g.status, "complete");
  assert.equal(g.verification.checker.error, CHECKS_SKIPPED_MSG);
  assert.match(g.verification.checker.error!, /skipped because the budget for this run was reached/);
  assert.deepEqual(t.log, [], "the corrections, the answer check and the text check were skipped too");
  assert.ok(t.events.some((e) => e.kind === "warning" && /skipped: the budget for this run was reached/.test(e.message)), "a run event says so");
  assert.ok(g.verification.totalClaims > 0);
});

test("the budget runs out after the checker: the guide keeps the checker's verdicts and the note records the later skipped steps", async () => {
  const t = setup({
    checkAnswers: (async () => {
      throw new BudgetExceededError();
    }) as Stages["checkAnswers"],
    // Started early, awaited later: its failure must not become an unhandled rejection.
    checkText: (async () => {
      throw new BudgetExceededError();
    }) as Stages["checkText"],
  });
  const g = await t.run();
  assert.equal(t.savedGuides.length, 1);
  assert.deepEqual(t.log, ["checker", "repair"]);
  assert.equal(g.verification.checker.error, CHECKS_SKIPPED_MSG);
  assert.ok(t.events.some((e) => e.kind === "warning" && /answer check/.test(e.message)));
});

test("a wrong login in the checker always fails the run, even after the writer produced a guide", async () => {
  const t = setup({
    runChecker: (async () => {
      throw new AuthSourceError();
    }) as Stages["runChecker"],
  });
  await assert.rejects(t.run(), AuthSourceError);
  assert.equal(t.savedGuides.length, 0);
});

test("a wrong login recorded on the meter fails the run at the next step", async () => {
  const t = setup({
    runChecker: (async (_c, claims) => {
      const { currentMeter } = await import("../spend/meter");
      currentMeter()!.fatal = new AuthSourceError();
      return { ...summarizeChecks(claims), costUsd: 0 };
    }) as Stages["runChecker"],
  });
  await assert.rejects(t.run(), AuthSourceError);
  assert.equal(t.savedGuides.length, 0);
});

test("out of budget before the writer produced a guide still fails the run", async () => {
  const t = setup({
    runWriter: (async () => {
      const { currentMeter } = await import("../spend/meter");
      currentMeter()!.fatal = new BudgetExceededError();
      return { guide: null, problem: "The agent reached its spending limit before finishing.", costUsd: 3, turns: 40, durationMs: 1, stopReason: "error_max_budget_usd" };
    }) as Stages["runWriter"],
  });
  await assert.rejects(t.run(), BudgetExceededError);
  assert.equal(t.savedGuides.length, 0);
});

test("with budget left, every check runs and nothing is noted as skipped", async () => {
  const t = setup();
  const g = await t.run();
  assert.deepEqual(t.log.sort(), ["answers", "checker", "repair", "text"]);
  assert.equal(g.verification.checker.error, null);
  assert.deepEqual([g.registration?.reason, g.consoleLook?.why], ["no_walkthrough", "Not opened in tests."], "with no walkthrough, no registration request is sent");
});

test("a switched-on walkthrough is saved on the guide and its cost added; one that gives nothing leaves the guide as it was", async () => {
  const w = { slug: "slack", provider: "Slack", startedAt: "", durationMs: 1, model: "sonnet", costUsd: 0.08, failure: null, summary: "s", steps: [], tries: [], stoppedAtStep: 1, problems: [], calls: [] };
  const on = setup({ walkthrough: (async () => ({ walkthrough: w, costUsd: 0.08 })) as Stages["walkthrough"] });
  const g = await on.run();
  assert.deepEqual(g.walkthrough, w);
  const off = setup({ walkthrough: (async () => null) as Stages["walkthrough"] });
  const g2 = await off.run();
  assert.equal(g2.walkthrough, undefined);
  assert.ok(Math.abs((g.run.costUsd ?? 0) - (g2.run.costUsd ?? 0) - 0.08) < 0.0001);
});

test("with a walkthrough, the checked guide is saved before it starts and saved again with its result", async () => {
  const w = { slug: "slack", provider: "Slack", startedAt: "", durationMs: 1, model: "sonnet", costUsd: 0.08, failure: null, summary: "s", steps: [], tries: [], stoppedAtStep: 1, problems: [], calls: [] };
  let savedWhenWalkStarted = -1;
  let hadWalkthroughWhenSaved: boolean | null = null;
  const t = setup({
    walkthrough: (async () => {
      savedWhenWalkStarted = t.savedGuides.length;
      hadWalkthroughWhenSaved = t.savedGuides[0] ? JSON.parse(JSON.stringify(t.savedGuides[0])).walkthrough !== undefined : null;
      return { walkthrough: w, costUsd: 0.08 };
    }) as Stages["walkthrough"],
  });
  const g = await t.run();
  assert.equal(savedWhenWalkStarted, 1, "saved once before the walkthrough started");
  assert.equal(hadWalkthroughWhenSaved, false, "that first save had no walkthrough yet");
  assert.equal(t.savedGuides.length, 2, "saved again at the end");
  assert.deepEqual(g.walkthrough, w);
});
