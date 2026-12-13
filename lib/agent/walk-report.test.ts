import { test } from "node:test";
import assert from "node:assert/strict";
import { linesFromReport, walkthroughData, WALKTHROUGH_SYSTEM } from "./walkthrough";
import { reportOfPrimary } from "./browser-agent";
import { isPrimaryName, type WalkReport } from "./walk-report";
import { MAIN_WAY, wayOf } from "./signup-rules";
import type { Guide } from "../guide/schema";

const report = (over: Partial<WalkReport> = {}): WalkReport => ({
  summary: "Did it.",
  primaryWithoutSigningIn: { finished: false, accountStep: 2, pageNote: "The console asks to sign in.", pageAsked: "sign_in", proof: ["s3"] },
  differences: [
    { method: 1, step: 2, difference: "The console is at a new address.", proof: ["s4"] },
    { method: 1, step: null, difference: "The guide misses the free plan limit.", proof: ["s9"] },
  ],
  methods: [{ name: "primary", reason: "Signed up and made the app.", status: "worked", extras: [], proof: ["s12"] }],
  ...over,
});
const guide = { steps: [{ title: "Sign up" }, { title: "Open the console" }, { title: "Make the app" }] } as unknown as Pick<Guide, "steps">;

test("the step that needed an account and the differences become the step and try lines the pages read", () => {
  const { steps, tries } = linesFromReport(report(), guide);
  assert.deepEqual(steps.map((s) => [s.number, s.title, s.reached, s.guide, s.difference]), [[2, "Open the console", "sign_in", "differs", "The console is at a new address."]]);
  assert.deepEqual(steps[0].proof, ["s3", "s4"]);
  assert.deepEqual(tries.map((t) => [t.kind, t.difference]), [["guide_link", "The guide misses the free plan limit."]]);
});

test("a primary method finished without signing in has no account step line", () => {
  const { steps } = linesFromReport(report({ primaryWithoutSigningIn: { finished: true, accountStep: null, pageNote: null, pageAsked: null, proof: ["s2"] }, differences: [] }), guide);
  assert.deepEqual(steps, []);
});

test("code fills the sign-up report from the primary method's result and its own key moments", () => {
  assert.equal(reportOfPrimary(report(), [{ key: "Account created" }])!.outcome, "account_created");
  assert.equal(reportOfPrimary(report({ methods: [{ name: "primary", reason: "", status: "blocked", extras: [], proof: [] }] }), [])!.outcome, "blocked_by_site");
  assert.equal(reportOfPrimary(report(), [])!.outcome, "other");
  assert.deepEqual(reportOfPrimary(report(), [])!.proof, ["s12"]);
});

test("primary and main both name the primary method", () => {
  for (const n of ["primary", "Primary method", "main"]) assert.ok(isPrimaryName(n));
  assert.ok(!isPrimaryName("Primary key"));
  assert.equal(wayOf("primary", []), MAIN_WAY);
  assert.equal(wayOf("main", []), MAIN_WAY);
});

test("the instructions name no provider, and the data writes none for empty lists", () => {
  assert.doesNotMatch(WALKTHROUGH_SYSTEM, /Granola|\{\{/);
  const g = { steps: [], beforeYouStart: [], endpointChecks: [], provider: { name: "Acme", website: null, developerDocsUrl: null, developerConsoleUrl: null }, oauth: { notes: "" }, composio: { answer: "x", toolkitUrl: null } } as unknown as Guide;
  const data = walkthroughData(g, []);
  for (const line of ["Method 1, the primary method: none", "Alternate methods: none", "Prerequisites: none", "Addresses the research already fetched: none"]) assert.ok(data.includes(line), line);
});

test("a method number names the primary method, a listed alternate in order, or a method the agent found", async () => {
  const { wayOfNumber } = await import("./signup-rules");
  const listed = ["API key", "MCP server"];
  assert.equal(wayOfNumber(1, listed), MAIN_WAY);
  assert.equal(wayOfNumber(2, listed), "API key");
  assert.equal(wayOfNumber(3, listed), "MCP server");
  assert.equal(wayOfNumber(4, listed), "Method 4");
});

test("a report that lists only some steps is not asked for the others, and its step numbers are not called wrong", async () => {
  const { checkReport } = await import("../guide/walkthrough");
  const { steps, tries } = linesFromReport(report(), guide);
  assert.deepEqual(checkReport(steps, tries, [{ id: "s3", tool: "navigate", input: {}, output: "", at: "" }, { id: "s4", tool: "navigate", input: {}, output: "", at: "" }, { id: "s9", tool: "navigate", input: {}, output: "", at: "" }] as never, 3, false), []);
});

test("no way to sign in becomes a not-offered step line with the agent's own sentence", () => {
  const { steps } = linesFromReport(report({ primaryWithoutSigningIn: { finished: false, accountStep: 1, pageNote: "Sign-in is only in the desktop app.", pageAsked: "no_sign_in", proof: ["s1"] }, differences: [] }), guide);
  assert.deepEqual(steps.map((s) => [s.number, s.reached, s.whatHappened]), [[1, "not_offered", "Sign-in is only in the desktop app."]]);
});

test("the stop rules: an 'are you human' check stops, an email-or-phone field does not", async () => {
  const { stopReason } = await import("./signup-rules");
  assert.equal(stopReason([], [], "Wait! Are you human?", false)?.reason, "human_check");
  const field = (label: string) => ({ n: 1, tag: "input", type: "text", label, autocomplete: "", name: "" });
  assert.equal(stopReason([field("Email or Phone Number")], [], "", false), null);
  assert.equal(stopReason([field("Phone number")], [], "", false)?.reason, "phone");
});
