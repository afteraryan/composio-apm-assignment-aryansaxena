import { test } from "node:test";
import assert from "node:assert/strict";
import { analyticsConfig, hostsFor, internalMarkFrom, keepEventsOnLegacyEndpoint } from "./config";
import { aiGenerations, trackRunEnded } from "./server";
import { scrubLog } from "./logs";

test("analytics is off without a key", () => {
  assert.equal(analyticsConfig({}), null);
  assert.equal(analyticsConfig({ POSTHOG_KEY: "  " }), null);
  assert.equal(analyticsConfig({ POSTHOG_KEY: "phc_x", POSTHOG_HOST: "http://us.i.posthog.com" }), null);
  assert.equal(analyticsConfig({ POSTHOG_KEY: "phc_x", POSTHOG_HOST: "not a url" }), null);
});

test("the host defaults to the US cloud and gets the matching assets and app hosts", () => {
  assert.deepEqual(analyticsConfig({ POSTHOG_KEY: "phc_x" }), { key: "phc_x", api: "https://us.i.posthog.com", assets: "https://us-assets.i.posthog.com", ui: "https://us.posthog.com" });
  assert.deepEqual(hostsFor("https://eu.i.posthog.com/"), { api: "https://eu.i.posthog.com", assets: "https://eu-assets.i.posthog.com", ui: "https://eu.posthog.com" });
  assert.deepEqual(hostsFor("https://ph.example.com"), { api: "https://ph.example.com", assets: "https://ph.example.com", ui: "https://ph.example.com" });
});

test("a run gives one $ai_generation per query and model, in one trace", () => {
  const usage = {
    version: 1 as const,
    queries: [
      { step: "Writer", stage: "writing" as const, startedAt: "a", endedAt: "b", durationMs: 2000, costUsd: 0.3, measured: true, models: [
        { model: "claude-sonnet", inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40, webSearches: 1, costUsd: 0.25 },
        { model: "claude-haiku", inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, costUsd: 0.05 },
      ] },
      { step: "Budget hit", stage: "research" as const, startedAt: "a", endedAt: "b", durationMs: 10, costUsd: 1, measured: false, models: [] },
    ],
  };
  const g = aiGenerations({ runId: "r1", app: "Slack", appSlug: "slack", ok: true, usage });
  assert.equal(g.length, 2);
  assert.equal(g[0].$ai_trace_id, "r1");
  assert.equal(g[0].$ai_model, "claude-sonnet");
  assert.equal(g[0].$ai_span_name, "Writer");
  assert.equal(g[0].$ai_total_cost_usd, 0.25);
  assert.equal(g[0].$ai_latency, 2);
});

test("run events do nothing and never throw without a key", () => {
  delete process.env.POSTHOG_KEY;
  assert.doesNotThrow(() => trackRunEnded({ ok: false, app: "X", appSlug: "x", runId: "r", estimatedCostUsd: 0, durationMs: 0, outcome: "failed" }));
});

test("log copies have secrets and email addresses replaced", () => {
  const env = { ADMIN_SECRET: "s3cret-value-123", GMAIL_APP_PASSWORD: "abcd efgh" };
  const out = scrubLog("login s3cret-value-123 for someone@example.com with abcd efgh", env);
  assert.equal(out, "login [ADMIN_SECRET] for [email] with [GMAIL_APP_PASSWORD]");
  assert.ok(scrubLog("x".repeat(9000), {}).endsWith("[cut]"));
});

test("the remote config keeps events on /e/, which content blockers do not block", () => {
  const out = JSON.parse(keepEventsOnLegacyEndpoint(JSON.stringify({ analytics: { endpoint: "/i/v0/e/" }, sessionRecording: { endpoint: "/s/" } })));
  assert.equal(out.analytics.endpoint, "/e/");
  assert.equal(out.sessionRecording.endpoint, "/s/");
  assert.equal(keepEventsOnLegacyEndpoint("not json"), "not json");
  assert.equal(keepEventsOnLegacyEndpoint('{"analytics":{"endpoint":"/x/"}}'), '{"analytics":{"endpoint":"/x/"}}');
});

test("?internal=1 marks a browser as internal, ?internal=0 removes the mark", () => {
  assert.equal(internalMarkFrom("?internal=1"), true);
  assert.equal(internalMarkFrom("?ref=x&internal=0"), false);
  assert.equal(internalMarkFrom(""), null);
  assert.equal(internalMarkFrom("?internal=yes"), null);
});
