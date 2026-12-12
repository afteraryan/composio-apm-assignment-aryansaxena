// Run with: npm test. The rule for the Agent-friendly tag: any method that worked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentFriendly } from "./agent-friendly";
import type { Walkthrough } from "./walkthrough";

const reg = (result: string, mcpOnly = false) => ({ result, mcpOnly });
const walk = (signUp: Partial<NonNullable<Walkthrough["signUp"]>> | null, calls: Walkthrough["calls"] = []) =>
  ({ steps: [], tries: [], calls, stoppedAtStep: null, signUp: signUp ? { calls: [], stop: null, appCreatedAt: null, ...signUp } : null }) as never;

test("an app created by code is agent-friendly, also for the MCP server only", () => {
  assert.equal(agentFriendly({ registration: reg("allowed") }), true);
  assert.equal(agentFriendly({ registration: reg("allowed", true) }), true);
});

test("a sign-up that created an account or registered an app is agent-friendly", () => {
  assert.equal(agentFriendly({ registration: reg("refused"), walkthrough: walk({ outcome: "account_created" }) }), true);
  assert.equal(agentFriendly({ registration: reg("not_offered"), walkthrough: walk({ outcome: "app_created" }) }), true);
});

test("a route the sign-up agent tried that registered an app is agent-friendly", () => {
  const call = { id: "s3", tool: "click", method: "Developer portal" } as never;
  assert.equal(agentFriendly({ registration: reg("refused"), walkthrough: walk({ outcome: "needs_person", stop: null, calls: [call], appCreatedAt: "s3" }) }), true);
});

test("nothing that worked is not agent-friendly", () => {
  assert.equal(agentFriendly({}), false);
  assert.equal(agentFriendly({ registration: reg("refused") }), false);
  assert.equal(agentFriendly({ registration: reg("not_checked"), walkthrough: walk({ outcome: "email_refused" }) }), false);
});

test("a method the agent itself reports as worked makes the guide agent-friendly too", async () => {
  const { agentFriendly, agentReportedWorked } = await import("./agent-friendly");
  const g = { registration: null, walkthrough: { calls: [], tries: [], steps: [], problems: [], stoppedAtStep: null, methodResults: [{ name: "Miro REST API", status: "worked" }, { name: "Marketplace", status: "blocked" }] } } as never;
  assert.equal(agentFriendly(g), true);
  assert.deepEqual(agentReportedWorked(g), ["Miro REST API"]);
  assert.equal(agentFriendly({ registration: null, walkthrough: null } as never), false);
});
