import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunEvent } from "../guide/schema";
import { deriveLiveGuide } from "./live-guide";

let seq = 0;
const ev = (t: number, kind: RunEvent["kind"], message: string, extra: Partial<RunEvent> = {}): RunEvent => ({ seq: ++seq, at: "2026-12-12T10:00:00.000Z", elapsedMs: t * 1000, kind, message, ...extra });
const draft = (t: number, phase: "start" | "done" | "restart", key?: string, step?: number, title?: string) => ev(t, "draft", "draft", { agent: "writer", data: { phase, key, step, title } });

const research = () => {
  seq = 0;
  return [
    ev(1, "early_answer", "Composio has a shared app"),
    ev(3, "agent", "Searcher app started", { agent: "app", data: { agent: "app", state: "started" } }),
    ev(3, "agent", "Searcher review started", { agent: "review", data: { agent: "review", state: "started" } }),
    ev(10, "search", "Searching: Acme OAuth app create", { agent: "app" }),
    ev(12, "read", "Read https://docs.acme.com/oauth/apps", { agent: "review", url: "https://docs.acme.com/oauth/apps" }),
  ];
};

test("while searchers work, each section names the searcher that feeds it and what it is doing", () => {
  const g = deriveLiveGuide(research());
  assert.equal(g.sections.steps.state, "research");
  assert.equal(g.sections.steps.line, 'Searcher app: searching "Acme OAuth app create"');
  assert.equal(g.sections.blockers.line, "Searcher review: reading docs.acme.com/oauth/apps");
  assert.equal(g.sections.overview.state, "waiting");
  assert.equal(g.sections.composio.state, "final", "Composio shows as soon as its check returns, with no mark");
  assert.equal(g.checked, false);
});

test("Composio is hidden until its check returns", () => {
  seq = 0;
  assert.equal(deriveLiveGuide([ev(0, "status", "Writing a guide for Acme")]).sections.composio.state, "hidden");
});

test("sections fill as the writer finishes them; steps show one by one", () => {
  const es = [
    ...research(),
    draft(20, "start", "overview"),
    draft(22, "done", "overview"),
    draft(23, "start", "blockers"),
    draft(30, "start", "steps"),
    draft(30, "start", "steps", 1, "Create the app"),
    draft(31, "done", "steps", 1, "Create the app"),
    draft(31, "start", "steps", 2, "Add the redirect URL"),
  ];
  const g = deriveLiveGuide(es);
  assert.equal(g.sections.overview.state, "written");
  assert.equal(g.sections.blockers.state, "writing");
  assert.equal(g.sections.steps.state, "writing");
  assert.deepEqual(g.stepsWritten, ["Create the app"]);
  assert.equal(g.sections.steps.line, "Writer: writing step 2: Add the redirect URL");
  assert.equal(g.sections.unknowns.line, "Writing");
});

test("when the writer is sent back, what it wrote shows Rewriting until written again", () => {
  const es = [
    ...research(),
    draft(20, "start", "overview"),
    draft(22, "done", "overview"),
    draft(23, "start", "alternateMethods"),
    draft(24, "done", "alternateMethods"),
    ev(40, "status", "The guide broke 1 writing rules; the agent was sent back to fix them."),
    draft(45, "restart"),
    draft(46, "start", "overview"),
    draft(48, "done", "overview"),
  ];
  const g = deriveLiveGuide(es);
  assert.equal(g.sections.overview.state, "written");
  assert.equal(g.sections.otherWays.state, "rewriting");
  assert.equal(g.sections.otherWays.line, "Writer: rewriting this section");
});

const done = (t: number, key: string, value: unknown, step?: number, title?: string) => ev(t, "draft", "draft", { agent: "writer", data: { phase: "done", key, step, title, value } });

test("the text of finished fields is collected from the draft events", () => {
  const overview = { howItWorks: "a", surprises: "b", decideFirst: "c" };
  const g = deriveLiveGuide([...research(), draft(20, "start", "overview"), done(22, "overview", overview), done(24, "beforeYouStart", ["An account"]), done(25, "alternateMethods", [{ name: "API key" }])]);
  assert.deepEqual(g.text.overview, overview);
  assert.deepEqual(g.text.beforeYouStart, ["An account"]);
  assert.deepEqual(g.text.alternateMethods, [{ name: "API key" }]);
  assert.equal(g.text.blockers, undefined);
  assert.deepEqual(g.text.steps, []);
});

test("Alternate methods listens to alternateMethods, and to otherWays in older run logs", () => {
  const methods = [{ name: "MCP server", description: "Reach boards from an AI tool.[[1]]", where: "https://mcp.acme.com", extras: [{ label: "Gives", type: "text", value: "A connection through an MCP server" }] }];
  const writing = deriveLiveGuide([...research(), draft(23, "start", "alternateMethods")]);
  assert.equal(writing.sections.otherWays.state, "writing");
  const g = deriveLiveGuide([...research(), draft(23, "start", "alternateMethods"), done(24, "alternateMethods", methods)]);
  assert.equal(g.sections.otherWays.state, "written");
  assert.deepEqual(g.text.alternateMethods, methods);
  assert.equal(g.text.otherWays, undefined);
  const old = deriveLiveGuide([...research(), draft(23, "start", "otherWays"), done(24, "otherWays", "Use an API key instead.")]);
  assert.equal(old.sections.otherWays.state, "written");
  assert.equal(old.text.otherWays, "Use an API key instead.");
  assert.equal(old.text.alternateMethods, undefined);
  const stopped = deriveLiveGuide([...research(), done(24, "otherWays", "Use an API key instead."), ev(40, "error", "The run failed")]);
  assert.equal(stopped.sections.otherWays.state, "written", "an old run that stopped keeps its text");
});

test("steps are kept in order of their number, with the latest value of each", () => {
  const g = deriveLiveGuide([
    ...research(),
    draft(30, "start", "steps"),
    done(32, "steps", { title: "Second" }, 2, "Second"),
    done(31, "steps", { title: "First" }, 1, "First"),
    done(33, "steps", { title: "Second, fixed" }, 2, "Second, fixed"),
  ]);
  assert.deepEqual(g.text.steps, [{ title: "First" }, { title: "Second, fixed" }]);
});

test("a restart of the writer clears the collected text", () => {
  const g = deriveLiveGuide([...research(), done(22, "overview", { howItWorks: "a" }), done(31, "steps", { title: "First" }, 1, "First"), draft(40, "restart")]);
  assert.equal(g.text.overview, undefined);
  assert.deepEqual(g.text.steps, []);
});

test("the check ends everything at once; the walkthrough works in Steps and Alternate methods; done shows the guide", () => {
  const base = [...research(), draft(20, "start", "overview"), draft(22, "done", "overview"), ev(50, "verify", "Checking 10 quotes")];
  assert.equal(deriveLiveGuide(base).sections.overview.state, "written", "still not checked while checking");
  const walk = [...base, ev(60, "status", "Our walkthrough agent is trying the guide with no account", { agent: "walkthrough" }), ev(61, "walkthrough", "Sign up: live", { agent: "walkthrough", data: { type: "live", method: "primary", url: "/x" } })];
  const g = deriveLiveGuide(walk);
  assert.equal(g.checked, true);
  assert.equal(g.stepsWritten, null);
  assert.equal(g.sections.overview.state, "checked");
  assert.equal(g.sections.facts.state, "checked");
  assert.equal(g.sections.steps.line, "Walkthrough agent: trying the guide's steps");
  assert.equal(g.sections.otherWays.line, "Walkthrough agent: tries the alternate methods too");
  const done = deriveLiveGuide([...walk, ev(90, "done", "Guide ready", { data: { slug: "acme", status: "complete", outcome: "guide" } })]);
  assert.equal(done.done, true);
  assert.equal(done.sections.steps.state, "final");
  assert.equal(done.sections.steps.line, null);
});

test("a section waiting for an agent at work shows it working; the walkthrough works in both of its sections", () => {
  const writing = [...research(), draft(20, "start", "overview")];
  const w = deriveLiveGuide(writing);
  assert.equal(w.sections.unknowns.line, "Writing");
  assert.equal(w.sections.unknowns.idle, false, "the writer is at work");
  assert.equal(w.sections.unknowns.quiet, true, "in grey: not on this section yet");
  assert.equal(w.sections.contacts.idle, true, "the checker has not started");
  const checking = deriveLiveGuide([...writing, draft(22, "done", "overview"), ev(50, "verify", "Checking 10 quotes")]);
  assert.equal(checking.sections.contacts.idle, false);
  assert.equal(checking.sections.contacts.line, "Checking");
  assert.equal(checking.sections.contacts.tool, "check");
  const walk = deriveLiveGuide([...writing, ev(60, "walkthrough", "Sign up: live", { agent: "walkthrough", data: { type: "live", method: "primary", url: "/x" } })]);
  assert.equal(walk.sections.otherWays.idle, false);
});

test("a run that stops with an error keeps what was written, unchecked, and stops the rest still", () => {
  const es = [
    ...research(),
    draft(20, "start", "overview"),
    done(22, "overview", { howItWorks: "a" }),
    draft(23, "start", "blockers"),
    draft(30, "start", "steps"),
    done(31, "steps", { title: "Create the app" }, 1, "Create the app"),
    draft(31, "start", "steps", 2, "Add the redirect URL"),
    ev(40, "error", "The run failed: the model stopped answering"),
  ];
  const g = deriveLiveGuide(es);
  assert.equal(g.failed, true);
  assert.equal(g.sections.overview.state, "written", "written text stays, marked not checked yet");
  assert.equal(g.sections.overview.still, true);
  assert.equal(g.sections.steps.state, "written", "the steps written so far stay");
  assert.equal(g.sections.blockers.state, "stopped", "started but not finished: nothing to show");
  assert.equal(g.sections.blockers.line, "The run stopped before this section");
  assert.equal(g.sections.blockers.still, true);
  assert.equal(g.sections.blockers.idle, true);
  assert.equal(g.sections.contacts.state, "stopped");
  assert.equal(g.sections.facts.state, "stopped");
  assert.equal(g.sections.composio.state, "final", "the Composio answer had arrived");
  const early = deriveLiveGuide([...research(), ev(15, "error", "The run failed: out of budget")]);
  assert.equal(early.sections.steps.state, "stopped", "no searcher line once the run stopped");
  assert.equal(early.sections.steps.line, "The run stopped before this section");
});

test("a run that stops during the walkthrough shows the checked guide as final", () => {
  const es = [...research(), ev(50, "verify", "Checking 10 quotes"), ev(61, "walkthrough", "Sign up: live", { agent: "walkthrough", data: { type: "live", method: "primary", url: "/x" } }), ev(90, "error", "The run failed: stopped")];
  const g = deriveLiveGuide(es);
  assert.equal(g.failed, true);
  assert.equal(g.checked, true);
  assert.equal(g.sections.steps.state, "final");
  assert.equal(g.sections.steps.line, null, "the walkthrough is no longer shown at work");
});

test("a run waiting for a free slot shows every section waiting to start, still", () => {
  seq = 0;
  const g = deriveLiveGuide([ev(0, "status", "Waiting for a free slot. 2 guides are ahead of this one.", { data: { queued: true, ahead: 2 } })]);
  assert.equal(g.queued, true);
  assert.equal(g.sections.steps.state, "waiting");
  assert.equal(g.sections.steps.line, "Waiting to start");
  assert.equal(g.sections.steps.still, true);
  assert.equal(g.sections.steps.idle, true);
  assert.equal(g.sections.composio.state, "hidden");
  const started = deriveLiveGuide([ev(0, "status", "Waiting", { data: { queued: true, ahead: 0 } }), ev(1, "early_answer", "Composio has a shared app")]);
  assert.equal(started.queued, false);
});
