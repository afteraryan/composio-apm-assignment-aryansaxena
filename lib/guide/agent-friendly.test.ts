// Run with: npm test. The rule for the Agent-friendly tag: our agent got an OAuth app for the main API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentFriendly, agentFriendlyWays, mainMethodWorked, mcpServerOnly, stoppedSteps } from "./agent-friendly";
import { upgradeAccountMarks, type Walkthrough } from "./walkthrough";

const reg = (result: string, mcpOnly = false) => ({ result, mcpOnly });
const walk = (signUp: Partial<NonNullable<Walkthrough["signUp"]>> | null, extra: Record<string, unknown> = {}) =>
  ({ steps: [], tries: [], calls: [], stoppedAtStep: null, signUp: signUp ? { calls: [], stop: null, appCreatedAt: null, ...signUp } : null, ...extra }) as never;

test("an app created by code is agent-friendly, but not one for the MCP server only", () => {
  assert.equal(agentFriendly({ registration: reg("allowed") }), true);
  assert.equal(agentFriendly({ registration: reg("allowed", true) }), false);
  assert.equal(mcpServerOnly({ registration: reg("allowed", true) }), true);
  assert.equal(mcpServerOnly({ registration: reg("allowed") }), false);
});

test("a sign-up that registered an app is agent-friendly; an account alone is not", () => {
  assert.equal(agentFriendly({ registration: reg("not_offered"), walkthrough: walk({ outcome: "app_created" }) }), true);
  assert.equal(agentFriendly({ registration: reg("refused"), walkthrough: walk({ outcome: "account_created" }) }), false);
});

test("another route that registered an app is agent-friendly, unless it is an MCP server", () => {
  const call = (method: string) => ({ id: "s3", tool: "click", method }) as never;
  assert.equal(agentFriendly({ registration: reg("refused"), walkthrough: walk({ outcome: "needs_person", calls: [call("Developer portal")], appCreatedAt: "s3" }) }), true);
  assert.equal(agentFriendly({ registration: reg("refused"), walkthrough: walk({ outcome: "needs_person", calls: [call("Acme MCP server")], appCreatedAt: "s3" }) }), false);
});

test("the agent's own report counts only for the guide's steps", () => {
  const g = (name: string) => ({ registration: null, walkthrough: walk(null, { problems: [], methodResults: [{ name, status: "worked" }] }) });
  assert.deepEqual(agentFriendlyWays(g("primary")), ["primary"]);
  // Zoom, 13 December 2026: a ChatGPT plugin, a token or an MCP server the agent says worked is no OAuth app.
  assert.equal(agentFriendly(g("Zoom plugin for ChatGPT")), false);
  assert.equal(agentFriendly(g("Personal API token")), false);
});

test("nothing that worked is not agent-friendly", () => {
  assert.equal(agentFriendly({}), false);
  assert.equal(agentFriendly({ registration: reg("refused") }), false);
  assert.equal(agentFriendly({ registration: null, walkthrough: null } as never), false);
});

test("an Account created mark on a page opened by address, or on another method, is removed on load", () => {
  // Gmail, 13 December 2026: the mark came from a console page the agent navigated to; its report says no account.
  const w = {
    signUp: {
      outcome: "account_created",
      appCreatedAt: null,
      calls: [
        { id: "s20", tool: "type", key: "Email verified" },
        { id: "s41", tool: "navigate", key: "Account created" },
      ],
    },
    methodResults: [{ name: "primary", status: "blocked" }],
    videos: [{ moments: [{ callId: "s41", key: "Account created" }, { callId: "s20", key: "Email verified" }] }],
  };
  upgradeAccountMarks(w);
  assert.equal((w.signUp.calls[1] as { key?: string }).key, undefined);
  assert.equal(w.signUp.outcome, "blocked");
  assert.deepEqual(w.videos[0].moments.map((m) => m.callId), ["s20"]);
  // Asana: a docs page read for another method.
  const a = { signUp: { outcome: "account_created", appCreatedAt: null, calls: [{ id: "s16", tool: "read_doc", method: "Personal access token", key: "Account created" }] }, methodResults: [] };
  upgradeAccountMarks(a);
  assert.equal(a.signUp.outcome, "stuck");
  // Pipedrive: a click on the primary method keeps its mark and outcome.
  const p = { signUp: { outcome: "account_created", appCreatedAt: null, calls: [{ id: "s29", tool: "left_click", key: "Account created" }] } };
  upgradeAccountMarks(p);
  assert.equal(p.signUp.calls[0].key, "Account created");
  assert.equal(p.signUp.outcome, "account_created");
});

test("the gold star needs the main steps to work with no step where our agent stopped", () => {
  const steps = [{ title: "Sign in" }, { title: "Register your client" }, { title: "Build the flow" }, { title: "Connect your own account" }];
  const g = (stoppedAtStep: number | null, reached = "needs_account") =>
    ({
      steps,
      provider: { name: "Granola" },
      registration: null,
      walkthrough: walk(null, {
        problems: [],
        methodResults: [{ name: "primary", status: "worked" }],
        stoppedAtStep,
        steps: [{ number: 4, reached }],
      }),
    }) as never;
  // Granola, 14 December 2026: the agent said the main steps worked, but step 4 says "Agent stopped".
  assert.deepEqual(stoppedSteps(g(4)), [4]);
  assert.equal(agentFriendlyWays(g(4)).includes("primary"), true);
  assert.equal(mainMethodWorked(g(4)), false);
  // A step that only opened is no stop.
  assert.deepEqual(stoppedSteps(g(4, "opened")), []);
  assert.equal(mainMethodWorked(g(null)), true);
});
