// Run with: npm test. The receipt the run page's "Time and cost of this run" pop-up shows, from recorded usage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReceipt, modelName, tokenLine, tokens, clock } from "./usage-view";
import type { ModelUsage, QueryUsage } from "./usage";

const T0 = Date.parse("2026-12-12T15:07:26.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const mu = (model: string, o: Partial<ModelUsage>): ModelUsage => ({ model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, costUsd: 0, ...o });
const q = (step: string, stage: QueryUsage["stage"], from: number, to: number, models: ModelUsage[], measured = true): QueryUsage => ({
  step,
  stage,
  startedAt: at(from),
  endedAt: at(to),
  durationMs: (to - from) * 1000,
  costUsd: models.reduce((t, m) => t + m.costUsd, 0),
  measured,
  models,
});

test("model names and numbers read the way the receipt shows them", () => {
  assert.equal(modelName("claude-sonnet-5-5"), "Sonnet 5.5");
  assert.equal(modelName("claude-haiku-5-5"), "Haiku 5.5");
  assert.equal(modelName("something-else"), "something-else");
  assert.equal(tokens(34), "34");
  assert.equal(tokens(8462), "8.5k");
  assert.equal(tokens(639544), "640k");
  assert.equal(tokens(1699028), "1.7M");
  assert.equal(clock(99_000), "1:39");
  assert.equal(tokenLine(mu("claude-sonnet-5-5", { inputTokens: 34, cacheReadTokens: 639544, cacheWriteTokens: 56493, outputTokens: 8462 })), "640k cached · 56k new · 8.5k out");
  assert.equal(tokenLine(mu("claude-haiku-5-5", { inputTokens: 86909, outputTokens: 5673, webSearches: 6 })), "87k in · 5.7k out · 6 searches");
});

test("batches of one step add up, stages keep their order, and parallel steps are flagged", () => {
  const r = buildReceipt({
    startedAt: at(0),
    finishedAt: at(413),
    usage: {
      version: 1,
      queries: [
        q("Searcher: reports", "research", 2, 38, [mu("claude-sonnet-5-5", { costUsd: 0.1156 }), mu("claude-haiku-5-5", { costUsd: 0.0123 })]),
        q("Searcher: app", "research", 2, 101, [mu("claude-sonnet-5-5", { costUsd: 0.3746 }), mu("claude-haiku-5-5", { costUsd: 0.0715 })]),
        q("Verifying the app", "before", -6, 0, [mu("claude-haiku-5-5", { inputTokens: 900, outputTokens: 60, costUsd: 0.0009 })]),
        q("Second check", "checking", 233, 245, [mu("claude-sonnet-5-5", { outputTokens: 100, costUsd: 0.1 })]),
        q("Second check", "checking", 233, 249, [mu("claude-sonnet-5-5", { outputTokens: 50, costUsd: 0.12 })]),
        q("Text check", "checking", 301, 326, [], false),
      ],
    },
  });
  assert.deepEqual(r.stages.map((s) => s.name), ["Before the run", "Research", "Checking"]);
  const check = r.stages[2].steps.find((s) => s.name === "Second check")!;
  assert.equal(check.time, "0:16");
  assert.equal(check.cost, "$0.220");
  assert.equal(check.models.length, 1);
  assert.equal(check.models[0].tokens, "0 in · 150 out");
  assert.equal(r.stages[1].steps[0].models[0].name, "Sonnet 5.5", "the costlier model comes first");
  assert.equal(r.stages[1].time, "1:39");
  assert.equal(r.overlap, true);
  assert.equal(r.unmeasured, true);
  assert.equal(r.stages[2].steps.find((s) => s.name === "Text check")!.unmeasured, true);
  assert.equal(r.totalTime, "6:53");
  assert.deepEqual(r.byModel.map((m) => m.name), ["Sonnet 5.5", "Haiku 5.5"]);
});
