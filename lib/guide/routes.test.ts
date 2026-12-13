// Run with: npm test. Ways to API access: where each is, and each tried route as its own method.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RouteInfo } from "../agent/findings";
import { routeOf } from "../agent/browser-agent";
import { routeWhereProblem } from "./routes";
import { methodStatuses, playerOf, PLAYERS } from "./walkthrough";

test("a route's address must be the page's address or stand in its quote", () => {
  const r: RouteInfo = { name: "Sandbox", gives: "sandbox", where: "https://sandbox.example.org/signup", needs: [] };
  assert.equal(routeWhereProblem(r, "https://sandbox.example.org/signup/", "anything at all here"), null);
  assert.equal(routeWhereProblem(r, "https://dev.example.org/docs", "Try it at sandbox.example.org/signup for free."), null);
  assert.equal(routeWhereProblem({ ...r, where: "npx example-cli apps create" }, "https://github.com/example/cli", "Run npx example-cli apps create to make an app."), null);
  assert.ok(routeWhereProblem(r, "https://dev.example.org/docs", "A sandbox exists."));
});

test("an action's route name becomes its method, and the method is judged by code", () => {
  assert.equal(routeOf("Sandbox account"), "Sandbox account");
  assert.equal(routeOf("a very long name for one way"), null);
  assert.equal(routeOf(undefined), null);
  assert.equal(playerOf({ id: "s4", tool: "left_click", method: "Sandbox account" }), "Sandbox account");
  assert.equal(playerOf({ id: "s5", tool: "left_click" }), PLAYERS.sign_up);
  const call = (id: string, method?: string, key?: string) => ({ id, at: "2026-12-12T00:00:00Z", tool: "left_click", input: {}, output: "", ...(method ? { method } : {}), ...(key ? { key } : {}) });
  const signUp = { startUrl: "https://x.dev", outcome: "app_created" as const, stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, appCreatedAt: "s3", calls: [call("s1"), call("s2", "Sandbox account"), call("s3", "Sandbox account"), call("s4", "Partner form", "A person is needed here")] };
  const statuses = methodStatuses({ walkthrough: { signUp, steps: [], tries: [], calls: [], stoppedAtStep: null } });
  assert.deepEqual(statuses.find((s) => s.name === "Sandbox account"), { name: "Sandbox account", status: "worked", label: "App registered" });
  assert.equal(statuses.find((s) => s.name === "Partner form")?.status, "blocked");
});

test("a route's where may stand anywhere on the page read, not only in the quote", () => {
  const r = { where: "partners@example.org" };
  const page = "Our MCP server is available on a case-by-case basis. Email partners@example.org to ask.";
  assert.equal(routeWhereProblem(r, "https://dev.example.org/docs/mcp", "Our MCP server is available on a case-by-case basis.", page), null);
  assert.match(routeWhereProblem(r, "https://dev.example.org/docs/mcp", "Our MCP server is available on a case-by-case basis.", "No contact here.") ?? "", /does not appear on the page/);
});
