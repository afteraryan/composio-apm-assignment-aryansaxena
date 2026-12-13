// Run with: npm test. The run page's view model, from the recorded Figma run (an old run: no agent tags) and from
// small hand-made event lists in the newer format.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { RunEvent } from "../guide/schema";
import { deriveRunModel, eventsUntil, fmt, minutesLeft, TYPICAL, titleOf, type PhaseView } from "./model";
import { runSentence } from "../guide/no-result";

const run = JSON.parse(readFileSync("lib/run-view/fixtures/figma-run.json", "utf8")) as { events: RunEvent[] };
const at = (s: number) => deriveRunModel(eventsUntil(run.events, s));
const full = deriveRunModel(run.events);

test("phase boundaries come from the events", () => {
  const p = Object.fromEntries(full.phases.map((x) => [x.id, x]));
  assert.equal(fmt(p.composio.end!), "0:01");
  assert.equal(fmt(p.search.start!), "0:01");
  assert.equal(fmt(p.search.end!), "1:16");
  assert.equal(fmt(p.write.end!), "3:24");
  assert.equal(fmt(p.check.end!), "4:21");
  assert.equal(p.ready.state, "done");
  assert.ok(full.phases.every((x) => x.state === "done"));

  const s20 = Object.fromEntries(at(20).phases.map((x) => [x.id, x.state]));
  assert.deepEqual(s20, { composio: "done", search: "active", write: "future", check: "future", ready: "future" });
  const s100 = Object.fromEntries(at(100).phases.map((x) => [x.id, x.state]));
  assert.deepEqual(s100, { composio: "done", search: "done", write: "active", check: "future", ready: "future" });
  const s0 = Object.fromEntries(at(0.5).phases.map((x) => [x.id, x.state]));
  assert.equal(s0.composio, "active");
});

test("an old run puts its searches and reads in one Searchers drawer and never guesses a searcher", () => {
  assert.equal(full.legacy, true);
  assert.deepEqual(full.agents.map((a) => a.id), ["searchers", "writer", "checker"]);
  const s = full.agents[0];
  assert.equal(s.name, "4 searchers");
  assert.equal(s.activity.phrase, "14 searches, 26 pages");
  assert.ok(s.rows.every((r) => ["search", "read", "endpoint", "warn"].includes(r.kind)));
  // The writer's two re-reads come after every searcher finished, so they are the writer's.
  const w = full.agents[1];
  assert.deepEqual(w.rows.filter((r) => r.kind === "read").map((r) => r.verb), ["Read again developers.figma.com"]);
  assert.deepEqual(w.rows.find((r) => r.kind === "read")!.titles, ["OAuth apps", "Republish OAuth apps"]);
});

test("counts: 14 searches, 26 pages, quotes 44 of 44, second check 36, 7, 2, 9 repaired", () => {
  const f = full.finished!;
  assert.equal(f.outcome, "ready");
  assert.equal(f.searches, 14);
  assert.equal(f.pages, 26);
  assert.deepEqual(f.quotes, { found: 44, total: 44 });
  assert.deepEqual(f.checked, { supported: 36, partly: 7, not: 2, repaired: 9 });
  assert.equal(fmt(f.took), "4:21");
  assert.equal(f.slug, "figma");
});

test("the checker's rows follow the verify events, with the current one live", () => {
  const c = full.agents.find((a) => a.id === "checker")!;
  assert.deepEqual(c.rows.map((r) => r.verb), ["Checked quotes", "Second check", "Repaired 9 claims", "Checked answers", "Saved the guide"]);
  assert.ok(c.rows.every((r) => !r.live));
  assert.equal(c.rows[0].content, "44 of 44 found word for word");
  assert.deepEqual(c.rows[1].segments?.filter((x) => x.tone).map((x) => x.text), ["36 supported", "7 partly", "2 not supported"]);
  const mid = at(230).agents.find((a) => a.id === "checker")!;
  assert.equal(mid.state, "live");
  assert.equal(mid.rows[mid.rows.length - 1].live, true);
  assert.equal(mid.activity.phrase, "Repairing doubted claims");
});

test("the writer plans, then writes, and says so without draft events", () => {
  const w100 = at(100).agents.find((a) => a.id === "writer")!;
  assert.equal(w100.state, "live");
  assert.equal(w100.activity.phrase, "Planning the guide from 38 notes");
  assert.equal(w100.rows[0].content, "From 38 notes on 11 questions");
  const w160 = at(160).agents.find((a) => a.id === "writer")!;
  assert.equal(w160.activity.phrase, "Writing the guide from 38 notes");
  assert.equal(w160.counts, "38 notes");
  const w = full.agents.find((a) => a.id === "writer")!;
  assert.equal(w.state, "done");
  assert.equal(w.activity.phrase, "Wrote the guide from 38 notes");
});

test("before the answer arrives the Composio card is checking; then it answers", () => {
  assert.equal(at(1).composio.state, "checking");
  assert.equal(at(1).starting.shown, true);
  const c = at(2).composio;
  assert.equal(c.state, "answered");
  if (c.state === "answered") {
    assert.equal(c.heading, "Composio already has a shared Figma app");
    assert.match(c.body, /^With it, you skip every step/);
    assert.ok(!/Developer console/.test(c.body));
    assert.deepEqual(c.links.map((l) => l.label), ["Composio's Figma page", "Figma developer console"]);
  }
  assert.equal(at(2).starting.shown, false);
});

test("row ids are stable as events arrive, so the page can keep its elements", () => {
  const a = at(30).agents[0].rows.map((r) => r.id);
  const b = at(60).agents[0].rows.map((r) => r.id);
  assert.deepEqual(b.slice(0, a.length), a);
});

test("duplicated and unordered events give the same model", () => {
  const shuffled = [...run.events].reverse().concat(run.events.slice(0, 20));
  assert.deepEqual(deriveRunModel(shuffled), full);
});

test("titles come from the address", () => {
  assert.equal(titleOf("https://developers.figma.com/docs/rest-api/oauth-apps/"), "OAuth apps");
  assert.equal(titleOf("https://developers.figma.com/docs/updates-to-figmas-developer-platform", "Figma"), "Updates to Figma’s developer platform");
  assert.equal(titleOf("https://mcp.figma.com/.well-known/oauth-authorization-server"), "OAuth server metadata");
  assert.equal(titleOf("https://help.figma.com/hc/en-us/articles/34963247780247"), "Help article 34963247780247");
});

// ---- Newer runs: agent tags, searcher start and finish, writer drafts, early logo.

let seq = 0;
const ev = (s: number, kind: RunEvent["kind"], message: string, extra: Partial<RunEvent> = {}): RunEvent => ({
  seq: ++seq,
  at: new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + s * 1000).toISOString(),
  elapsedMs: Math.round(s * 1000),
  kind,
  message,
  ...extra,
});

function newRun(): RunEvent[] {
  seq = 0;
  const names = ["app", "review", "reports", "cost-and-other-ways"];
  return [
    ev(0, "status", "Writing a guide for Asana", { data: { providerName: "Asana", slug: "asana" } }),
    ev(0, "status", "Checking Composio's toolkit page"),
    ev(0.9, "logo", "Logo found early at https://asana.com/apple-touch-icon.png", { data: { url: "/api/logos/asana?v=1", sourceUrl: "https://asana.com/apple-touch-icon.png", early: true } }),
    ev(1.5, "early_answer", "Composio has no shared Asana app, so you need your own. This guide shows how.", {
      data: { providerName: "Asana", composioManagedOAuth: "no", composioToolkitUrl: "https://docs.composio.dev/toolkits/asana", developerConsoleUrl: null, consoleUrlChecked: false },
    }),
    ev(1.6, "status", "Research started"),
    ev(1.6, "status", `4 searchers started: ${names.join(", ")}`),
    ...names.map((n) => ev(1.6, "agent", `Searcher "${n}" started`, { agent: n, data: { agent: n, state: "started" } })),
    ev(5, "search", "Searching: asana oauth app", { agent: "app" }),
    ev(6, "read", "Reading: https://developers.asana.com/docs/oauth", { agent: "app", url: "https://developers.asana.com/docs/oauth" }),
    ev(6.5, "search", "Searching: asana app review time", { agent: "reports" }),
    ev(7, "read", "Reading: https://developers.asana.com/docs/scopes", { agent: "app", url: "https://developers.asana.com/docs/scopes" }),
    ev(8, "warning", "No readable text: https://forum.asana.com/t/1. Nothing.", { agent: "reports", url: "https://forum.asana.com/t/1" }),
    ev(9, "status", "Found (create_app): Anyone can create an app", { agent: "app" }),
    ev(30, "agent", 'Searcher "reports" finished', { agent: "reports", data: { agent: "reports", state: "finished", searches: 1, pages: 0 } }),
    ...["app", "review", "cost-and-other-ways"].map((n, i) => ev(40 + i, "agent", `Searcher "${n}" finished`, { agent: n, data: { agent: n, state: "finished" } })),
    ev(43, "status", "Writing the guide from the searcher's findings", { agent: "writer" }),
    ev(60, "status", "Writing the guide. This takes about a minute.", { agent: "writer" }),
    ev(61, "draft", "Writing provider", { agent: "writer", data: { phase: "start", key: "provider" } }),
    ev(62, "draft", "Wrote provider", { agent: "writer", data: { phase: "done", key: "provider" } }),
    ev(62, "draft", "Writing summary", { agent: "writer", data: { phase: "start", key: "summary" } }),
    ev(64, "draft", "Wrote summary", { agent: "writer", data: { phase: "done", key: "summary" } }),
    ev(64, "draft", "Writing timeNotes", { agent: "writer", data: { phase: "start", key: "timeNotes" } }),
    ev(70, "draft", "Wrote timeNotes", { agent: "writer", data: { phase: "done", key: "timeNotes" } }),
    ev(70, "draft", "Writing steps", { agent: "writer", data: { phase: "start", key: "steps" } }),
    ev(71, "draft", "Writing step 1: Sign in", { agent: "writer", data: { phase: "start", key: "steps", step: 1, title: "Sign in" } }),
    ev(75, "draft", "Wrote step 1: Sign in", { agent: "writer", data: { phase: "done", key: "steps", step: 1, title: "Sign in" } }),
    ev(75, "draft", "Writing step 2: Create the app", { agent: "writer", data: { phase: "start", key: "steps", step: 2, title: "Create the app" } }),
  ];
}

test("a newer run has one drawer per searcher, each with its own rows and finish time", () => {
  const events = newRun();
  const m = deriveRunModel(events);
  assert.equal(m.legacy, false);
  assert.deepEqual(m.agents.map((a) => a.id), ["app", "review", "reports", "cost-and-other-ways", "writer", "checker"]);
  const byId = Object.fromEntries(m.agents.map((a) => [a.id, a]));
  assert.equal(byId.app.role, "Searcher");
  assert.equal(byId["cost-and-other-ways"].name, "cost and other ways");
  assert.equal(byId["cost-and-other-ways"].short, "cost");
  assert.deepEqual(byId.app.rows.map((r) => r.kind), ["search", "read"]);
  assert.equal(byId.app.rows[1].content, "Oauth, Scopes".replace("Oauth", "OAuth"));
  assert.deepEqual(byId.reports.rows.map((r) => r.kind), ["search", "warn"]);
  assert.equal(byId.reports.end, 30);
  assert.equal(byId.reports.state, "done");
  assert.equal(byId.reports.activity.phrase, "1 search, 0 pages");
  assert.equal(byId.app.end, 40);
  assert.equal(m.logo?.url, "/api/logos/asana?v=1");
});

test("a searcher still working while others finished stays live", () => {
  const events = newRun().filter((e) => e.elapsedMs <= 35_000);
  const m = deriveRunModel(events);
  const byId = Object.fromEntries(m.agents.map((a) => [a.id, a]));
  assert.equal(byId.reports.state, "done");
  assert.equal(byId.app.state, "live");
  assert.equal(byId.app.counts, "1 search, 2 pages");
  assert.equal(byId.writer.state, "wait");
  assert.equal(byId.writer.activity.phrase, "Waiting for the searchers");
});

test("writer drafts become rows: sections grouped, steps one by one, the current one live", () => {
  const m = deriveRunModel(newRun());
  const w = m.agents.find((a) => a.id === "writer")!;
  assert.deepEqual(
    w.rows.map((r) => `${r.live ? "*" : ""}${r.verb} ${r.content}`),
    ["Planned the guide From 1 note", "Wrote Overview", "Wrote Time", "Wrote Step 1: Sign in", "*Writing Step 2: Create the app"],
  );
  assert.equal(w.activity.phrase, "Writing Step 2: Create the app");
  assert.equal(w.activity.tool, "pencil");
  assert.equal(w.counts, "2 sections, 1 step");
});

test("a failed run marks the working phase and agents as failed and keeps the error", () => {
  const events = newRun().filter((e) => e.elapsedMs <= 20_000);
  events.push(ev(21, "error", "The run failed: boom"));
  const m = deriveRunModel(events);
  assert.equal(m.failed?.message, "boom");
  assert.equal(m.phases.find((p) => p.id === "search")!.state, "failed");
  assert.equal(m.agents.find((a) => a.id === "app")!.state, "failed");
  assert.equal(m.agents.find((a) => a.id === "writer")!.state, "wait");
  assert.equal(m.finished, null);
});

test("an unknown run id and a provider that was not found get their own end states", () => {
  seq = 0;
  const nf = deriveRunModel([ev(0, "error", "No run with this id.")]);
  assert.equal(nf.failed?.notFound, true);
  assert.equal(nf.composio.state, "none");
  const events = newRun();
  events.push(ev(100, "done", "No such provider was found", { data: { slug: "asana", status: "complete", outcome: "provider_not_found", costUsd: 0, durationMs: 100000 } }));
  assert.equal(deriveRunModel(events).finished?.outcome, "not_found");
});

test("a writer that starts its answer again is counted once, for the answer it kept (real Asana run)", () => {
  const asana = JSON.parse(readFileSync("lib/run-view/fixtures/asana-run.json", "utf8")) as { events: RunEvent[] };
  const guide = JSON.parse(readFileSync("lib/guide/fixtures/asana.json", "utf8")) as { steps: unknown[] };
  // The saved guide gets one step added by code after the writer (the auth config ID step), so count the writer's own.
  const writerSteps = guide.steps.filter((s) => !(s as { sessionCode?: unknown }).sessionCode).length;
  const m = deriveRunModel(asana.events);
  const w = m.agents.find((a) => a.id === "writer")!;
  const kept = w.rows.filter((r) => (r.kind === "step" || r.kind === "section") && !r.superseded);
  const steps = kept.filter((r) => r.kind === "step").length;
  assert.equal(steps, writerSteps);
  assert.match(w.activity.phrase, new RegExp(`, ${writerSteps} steps$`));
  assert.equal(w.activity.phrase, `${kept.filter((r) => r.kind === "section").length} sections, ${writerSteps} steps`);
  assert.equal(w.rows.filter((r) => r.verb === "Started again").length, 1);
  assert.ok(w.rows.filter((r) => r.superseded).length > 0);
  assert.ok(!w.rows.some((r) => /placeholder/i.test(r.content)), "no _placeholder keys");
  // Live, during the second pass: counts describe the second pass only.
  const live = deriveRunModel(eventsUntil(asana.events, 215)).agents.find((a) => a.id === "writer")!;
  assert.match(live.counts ?? "", /^\d+ sections, [1-7] steps$/);
});

test("a real run for a made-up name ends on Not found, with the counts the card states (Xerolux Accounting)", () => {
  const nf = JSON.parse(readFileSync("lib/run-view/fixtures/not-found-run.json", "utf8")) as { events: RunEvent[] };
  const m = deriveRunModel(nf.events, { input: "Xerolux Accounting" });
  assert.equal(m.failed, null);
  assert.equal(m.finished?.outcome, "not_found");
  assert.equal(m.finished?.slug, "xerolux-accounting");
  // Four searchers, the writer and the checker all started.
  assert.equal(m.finished?.agents, 6);
  assert.equal(m.finished?.searches, 18);
  assert.equal(m.finished?.pages, 6);
  assert.equal(fmt(m.finished!.took), "1:22");
  assert.equal(runSentence(m.finished!), "6 agents ran 18 searches and read 6 pages in 1:22.");
  // The writer wrote no guide and the checker had no claims: their summaries say so.
  assert.equal(m.agents.find((a) => a.id === "writer")!.activity.phrase, "Reported that no app was found");
  assert.equal(m.agents.find((a) => a.id === "checker")!.activity.phrase, "Nothing to check");
  // The last phase does not claim readiness.
  const last = m.phases.at(-1)!;
  assert.equal(last.state, "notfound");
  assert.equal(last.name, "Not found");
  assert.ok(m.phases.slice(0, -1).every((p) => p.state === "done"));
  // Before the final event the last phase is still the usual one.
  const before = deriveRunModel(eventsUntil(nf.events, 82));
  assert.equal(before.finished, null);
  assert.equal(before.phases.at(-1)!.name, "Ready");
  assert.equal(before.phases.at(-1)!.state, "future");
});

test("a run whose app has no OAuth ends as no_oauth, and its last phase stays Ready (fixture)", () => {
  const no = JSON.parse(readFileSync("lib/run-view/fixtures/no-oauth-run.json", "utf8")) as { events: RunEvent[] };
  const m = deriveRunModel(no.events);
  assert.equal(m.finished?.outcome, "no_oauth");
  assert.equal(m.provider, "Tallybook");
  assert.equal(m.phases.at(-1)!.state, "done");
  assert.equal(m.phases.at(-1)!.name, "Ready");
  assert.match(m.agents.find((a) => a.id === "writer")!.activity.phrase, /sections/);
  assert.notEqual(m.agents.find((a) => a.id === "checker")!.activity.phrase, "Nothing to check");
});

test("a run that only waits in the queue shows the waiting line, no Composio check, and a timer that has not started", () => {
  const q = (seq: number, ahead: number): RunEvent => ({ seq, at: "2026-12-11T10:00:00.000Z", elapsedMs: seq * 5000, kind: "status", message: ahead === 0 ? "Waiting for a free slot. You are next." : `Waiting for a free slot. ${ahead} guides are ahead of this one.`, data: { queued: true, ahead, providerName: "Acme", slug: "acme" } });
  const waiting = deriveRunModel([q(1, 2), q(2, 0)]);
  assert.equal(waiting.provider, "Acme");
  assert.equal(waiting.starting.shown, true);
  assert.equal(waiting.starting.text, "Waiting for a free slot. You are next.");
  assert.equal(waiting.composio.state, "none");
  assert.equal(waiting.startEpochMs, null);
  assert.equal(waiting.lastT, 0);
  const started = deriveRunModel([q(1, 0), { seq: 2, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }]);
  assert.equal(started.startEpochMs, Date.parse("2026-12-11T10:05:00.000Z"));
  assert.equal(started.starting.text, "Starting 4 searchers");
  assert.equal(started.composio.state, "checking");
});

test("while a run waits no phase is active and the model says it waits; a run that never waited is not marked as waiting", () => {
  const q: RunEvent = { seq: 1, at: "2026-12-11T10:00:00.000Z", elapsedMs: 0, kind: "status", message: "Waiting for a free slot. You are next.", data: { queued: true, ahead: 0, providerName: "Acme", slug: "acme" } };
  const waiting = deriveRunModel([q]);
  assert.equal(waiting.waiting, true);
  assert.ok(waiting.phases.every((p) => p.state === "future"));
  assert.equal(waiting.failed, null);
  const started = deriveRunModel([q, { seq: 2, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }]);
  assert.equal(started.waiting, false);
  assert.equal(started.phases.find((p) => p.id === "composio")!.state, "active");
  assert.equal(full.waiting, false);
});

test("a run whose log ends while it waited says the server restarted and nothing was charged, and no phase is failed", () => {
  const q: RunEvent = { seq: 1, at: "2026-12-11T10:00:00.000Z", elapsedMs: 0, kind: "status", message: "Waiting for a free slot. 1 guide is ahead of this one.", data: { queued: true, ahead: 1, providerName: "Acme", slug: "acme" } };
  const cut: RunEvent = { seq: 2, at: "2026-12-11T10:30:00.000Z", elapsedMs: 0, kind: "error", message: "This run was interrupted before it finished." };
  const m = deriveRunModel([q, cut]);
  assert.equal(m.failed?.neverStarted, true);
  assert.equal(m.failed?.message, "The server restarted before this guide's turn came. Nothing was charged. Search for the app again to start it.");
  assert.ok(m.phases.every((p) => p.state === "future"), "the Composio phase is not shown as failed");
  assert.equal(m.waiting, false);
  // A run that had started keeps the generic interrupted message and its failed phase.
  const ran = deriveRunModel([q, { seq: 2, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }, { seq: 3, at: "2026-12-11T10:06:00.000Z", elapsedMs: 60000, kind: "error", message: "This run was interrupted before it finished." }]);
  assert.equal(ran.failed?.neverStarted, false);
  assert.equal(ran.failed?.interrupted, true);
  assert.ok(ran.phases.some((p) => p.state === "failed"));
});

test("while a run waits the model gives the number of guides ahead from the latest waiting event, and hides the header hint and timer", () => {
  const q = (seq: number, ahead: number): RunEvent => ({ seq, at: "2026-12-11T10:00:00.000Z", elapsedMs: 0, kind: "status", message: "Waiting for a free slot.", data: { queued: true, ahead, providerName: "Acme", slug: "acme" } });
  assert.equal(deriveRunModel([q(1, 3)]).queueAhead, 3);
  assert.equal(deriveRunModel([q(1, 3), q(2, 1)]).queueAhead, 1);
  assert.equal(deriveRunModel([q(1, 3), q(2, 1), q(3, 0)]).queueAhead, 0);
  assert.equal(deriveRunModel([q(1, 3)]).headerRight, false);
  const started = deriveRunModel([q(1, 0), { seq: 2, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }]);
  assert.equal(started.queueAhead, null);
  assert.equal(started.headerRight, true);
  assert.equal(deriveRunModel([{ seq: 1, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }]).headerRight, true);
});

test("a run cut off while it waited has no timer or took time in the header; a run that ran and was cut off keeps it", () => {
  const q: RunEvent = { seq: 1, at: "2026-12-11T10:00:00.000Z", elapsedMs: 0, kind: "status", message: "Waiting for a free slot.", data: { queued: true, ahead: 1, providerName: "Acme", slug: "acme" } };
  const cut: RunEvent = { seq: 2, at: "2026-12-11T10:30:00.000Z", elapsedMs: 0, kind: "error", message: "This run was interrupted before it finished." };
  const m = deriveRunModel([q, cut]);
  assert.equal(m.headerRight, false);
  assert.equal(m.queueAhead, null);
  const ran = deriveRunModel([q, { seq: 2, at: "2026-12-11T10:05:00.000Z", elapsedMs: 0, kind: "status", message: "Writing a guide for Acme", data: { providerName: "Acme", slug: "acme" } }, { seq: 3, at: "2026-12-11T10:06:00.000Z", elapsedMs: 60000, kind: "error", message: "This run was interrupted before it finished." }]);
  assert.equal(ran.headerRight, true);
});

test("a section the writer starts twice in one answer has one line, not two", () => {
  const events = newRun();
  let s = 80;
  const d = (phase: "start" | "done", key: string) => ev(s++, "draft", `${phase} ${key}`, { agent: "writer", data: { phase, key } });
  events.push(d("start", "alternateMethods"), d("done", "alternateMethods"), d("start", "cost"), d("done", "cost"), d("start", "alternateMethods"), d("done", "alternateMethods"));
  const writer = deriveRunModel(events).agents.find((a) => a.id === "writer")!;
  const sections = writer.rows.filter((r) => r.kind === "section" && !r.superseded).map((r) => r.content);
  assert.equal(sections.filter((c) => c === sections.find((x) => /alternate methods/i.test(x))).length, 1);
  assert.equal(new Set(writer.rows.map((r) => r.id)).size, writer.rows.length);
});

test("the checker shows finished once the walkthrough starts, not only at the end of the run", () => {
  const events = newRun();
  events.push(
    ev(90, "verify", "Fetching 12 cited pages", { agent: "checker" }),
    ev(120, "status", "Walking through the guide", { agent: "walkthrough" }),
    ev(150, "walkthrough", "Opened https://example.com: opened", { agent: "walkthrough" }),
  );
  const checker = deriveRunModel(events).agents.find((a) => a.id === "checker")!;
  assert.equal(checker.state, "done");
  assert.equal(checker.end, 120);
});

// The time left estimate: until the guide is ready (the check ends), from TYPICAL.
const ph = (id: PhaseView["id"], state: PhaseView["state"], start: number | null = null, end: number | null = null): PhaseView => ({ id, name: id, state, start, end, typical: 0 });

test("time left: what remains of the current phase plus the phases not started, in whole minutes", () => {
  const searching = [ph("composio", "done", 0, 2), ph("search", "active", 2), ph("write", "future"), ph("check", "future"), ph("ready", "future")];
  // 20 s into a search: (138 - 18) + 143 + 97 = 360 s.
  assert.equal(minutesLeft(searching, 20), Math.round((TYPICAL.search - 18 + TYPICAL.write + TYPICAL.check) / 60));
  assert.equal(minutesLeft(searching, 20), 6);
  const checking = [ph("composio", "done", 0, 2), ph("search", "done", 2, 140), ph("write", "done", 140, 280), ph("check", "active", 280), ph("ready", "future")];
  assert.equal(minutesLeft(checking, 300), 1, "77 s left rounds to 1");
  assert.equal(minutesLeft(checking, 900), 1, "a phase that runs long never shows less than 1 minute");
});

test("time left: the Composio check beside the search does not hide the search", () => {
  const both = [ph("composio", "active", 0), ph("search", "active", 1), ph("write", "future"), ph("check", "future"), ph("ready", "future")];
  assert.equal(minutesLeft(both, 1), Math.round((TYPICAL.search + TYPICAL.write + TYPICAL.check) / 60));
});

test("time left is hidden while the run waits, once the check is over, when the run is done and when it failed", () => {
  const future = [ph("composio", "future"), ph("search", "future"), ph("write", "future"), ph("check", "future"), ph("ready", "future")];
  assert.equal(minutesLeft(future, 0), null, "waiting for a free slot");
  const walking = [ph("composio", "done", 0, 2), ph("search", "done", 2, 140), ph("write", "done", 140, 280), ph("check", "active", 280), ph("walkthrough", "active", 380), ph("ready", "future")];
  assert.equal(minutesLeft(walking, 400), null, "the walkthrough started: the guide is ready");
  const done = [ph("composio", "done", 0, 2), ph("search", "done", 2, 140), ph("write", "done", 140, 280), ph("check", "done", 280, 380), ph("ready", "done", 380)];
  assert.equal(minutesLeft(done, 400), null);
  const failed = [ph("composio", "done", 0, 2), ph("search", "failed", 2), ph("write", "future"), ph("check", "future"), ph("ready", "future")];
  assert.equal(minutesLeft(failed, 30), null);
});

test("time left on a recorded run: during the search of the Figma run", () => {
  assert.equal(minutesLeft(at(20).phases, 20), 6);
  assert.equal(minutesLeft(full.phases, full.lastT), null);
});

test("a developer docs address from the first check shows as a docs link, never as a console link", () => {
  seq = 0;
  const events = [
    ev(0, "status", "Writing a guide for Skyscanner", { data: { providerName: "Skyscanner", slug: "skyscanner" } }),
    ev(1, "early_answer", "Composio's list of OAuth apps has no Skyscanner. Developer docs: https://developers.skyscanner.net/.", {
      data: { providerName: "Skyscanner", composioManagedOAuth: "no", composioToolkitUrl: null, developerConsoleUrl: null, consoleUrlChecked: false, developerDocsUrl: "https://developers.skyscanner.net/" },
    }),
  ];
  const c = deriveRunModel(events).composio;
  assert.equal(c.state, "answered");
  if (c.state === "answered") {
    assert.deepEqual(c.links.map((l) => l.label), ["Skyscanner developer docs"]);
    assert.ok(!/Developer docs/.test(c.body));
  }
});
