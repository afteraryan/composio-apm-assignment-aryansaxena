// Run with: npm test. The step format check shared by the single agent and the writer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AgentGuideSchema } from "../guide/schema";
import { answerFromGuide } from "../guide/answer-fixture";
import { RunContext } from "./context";
import { stepFormatHook } from "./research";

test("an answer whose steps break a writing rule is sent back once, then accepted", async () => {
  const ctx = new RunContext(() => {});
  const limits = { softDeadlineMs: 360_000, hardDeadlineMs: 420_000 };
  ctx.softDeadline = Date.now() + limits.softDeadlineMs;
  const guide = JSON.parse(readFileSync("data/guides/slack.json", "utf8"));
  const answer = { ...answerFromGuide(guide), providerFound: { found: true, reason: "test" }, steps: guide.steps.map((s: object) => ({ ...s, finishedWhen: "" })) };
  assert.equal(AgentGuideSchema.safeParse(answer).success, true, "the saved guide must be a valid answer for this test to mean anything");
  const hook = stepFormatHook(ctx, { composioConnects: true, ownCode: false }, limits);
  const call = (tool_name: string) => hook({ tool_name, tool_input: answer } as never, undefined, { signal: new AbortController().signal });
  assert.deepEqual(await call("mcp__research__read_page"), {});
  assert.match(JSON.stringify(await call("StructuredOutput")), /"deny".*finishedWhen/);
  assert.deepEqual(await call("StructuredOutput"), {});
});

test("an answer with missing proof numbers is not sent back: code cannot see the pages", async () => {
  const ctx = new RunContext(() => {});
  const limits = { softDeadlineMs: 360_000, hardDeadlineMs: 420_000 };
  ctx.softDeadline = Date.now() + limits.softDeadlineMs;
  const guide = JSON.parse(readFileSync("data/guides/slack.json", "utf8"));
  const unmarked = JSON.parse(JSON.stringify(guide).replace(/\[\[\d+\]\]/g, ""));
  const answer = { ...answerFromGuide(unmarked), providerFound: { found: true, reason: "test" }, blockers: [] };
  const hook = stepFormatHook(ctx, { composioConnects: true, ownCode: false }, limits);
  assert.deepEqual(await hook({ tool_name: "StructuredOutput", tool_input: answer } as never, undefined, { signal: new AbortController().signal }), {});
});
