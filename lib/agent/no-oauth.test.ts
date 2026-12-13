// Run with: npm test. Providers with no OAuth (13 December 2026): when the searchers found nothing on a site of the
// provider's they could read, code writes the page and no writer or check runs; otherwise the writer runs as before.
// Every model call, network call and disk write is replaced. No model is called.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Stages } from "./run";
import type { Guide, PageRead, RunEvent, RunRecord } from "../guide/schema";
import type { RunContext } from "./context";
import { noLook } from "../guide/console-look";
import { RunMeter, withMeter } from "../spend/meter";

process.env.GUIDES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "no-oauth-"));
let execute: typeof import("./run").execute;
let FindingsStore: typeof import("./findings").FindingsStore;
let foundNothing: typeof import("./findings").foundNothing;
let agentView: typeof import("../guide/agent-view").agentView;
before(async () => {
  ({ execute } = await import("./run"));
  ({ FindingsStore, foundNothing } = await import("./findings"));
  ({ agentView } = await import("../guide/agent-view"));
});

const SITE = "https://aftertales.afteraryan.com";
const read = (url: string, checkable = true): PageRead => ({ url, finalUrl: null, status: checkable ? 200 : 403, chars: checkable ? 900 : 0, checkable, note: null, readBy: "agent" });
const finding = { question: "create_app" as const, claim: "x", sourceUrl: `${SITE}/`, quote: "y", statedBy: "provider_docs" as const, confirmed: true as const };

test("code writes the page only when no finding was recorded and a page of the provider's own site was read", () => {
  const store = () => new FindingsStore({ pages: new Map() } as unknown as RunContext);
  const domains = ["afteraryan.com"];
  assert.equal(foundNothing(store(), [read(`${SITE}/`)], domains), true, "nothing found, home page read");
  const withFinding = store();
  withFinding.findings.push(finding);
  assert.equal(foundNothing(withFinding, [read(`${SITE}/`)], domains), false, "one finding: the writer runs");
  assert.equal(foundNothing(store(), [read(`${SITE}/`, false), read("https://www.reddit.com/r/x")], domains), false, "own site blocked us: the writer runs");
  assert.equal(foundNothing(store(), [read(`${SITE}/`)], []), false, "no website known: the writer runs");
});

test("closing create_app needs the searcher's oauth answer", () => {
  const s = new FindingsStore({ pages: new Map() } as unknown as RunContext);
  s.findings.push(finding);
  assert.match(s.close({ question: "create_app", status: "answered", tried: [], note: "n" }) ?? "", /also give oauth/);
  assert.equal(s.close({ question: "create_app", status: "answered", tried: [], note: "n", oauth: "no" }), null);
});

function setup(search: (ctx: RunContext) => InstanceType<typeof FindingsStore>) {
  const saved = JSON.parse(readFileSync(path.join("lib", "guide", "fixtures", "aftertales.json"), "utf8")) as Guide;
  const log: string[] = [];
  const events: RunEvent[] = [];
  const savedGuides: Guide[] = [];
  const record = { runId: "no-oauth-test-1", slug: "aftertales", input: "aftertales", providerName: "Aftertales", status: "running", startedAt: "", finishedAt: null, events, error: null } as RunRecord;
  const note = (name: string) => (async () => {
    log.push(name);
    throw new Error(`${name} must not run in this test`);
  });
  const stages: Partial<Stages> = {
    checkComposio: (async () => ({ answer: saved.composio, toolkitText: null, providerLinks: [], redirectUri: null, relatedToolkits: [] })) as unknown as Stages["checkComposio"],
    runSearch: (async (ctx) => ({ store: search(ctx), problem: null, costUsd: 0.3, turns: 5, durationMs: 1, stopReason: "success", sendBacks: 0, searchers: [] })) as Stages["runSearch"],
    runWriter: (async () => {
      log.push("writer");
      return { guide: null, problem: "test writer", costUsd: 0, turns: 0, durationMs: 1, stopReason: "test" };
    }) as Stages["runWriter"],
    runChecker: note("checker") as unknown as Stages["runChecker"],
    repairClaims: note("repair") as unknown as Stages["repairClaims"],
    checkAnswers: note("answers") as unknown as Stages["checkAnswers"],
    checkText: note("text") as unknown as Stages["checkText"],
    findOauthMetadata: (async () => 0) as Stages["findOauthMetadata"],
    fetchLogo: (async () => null) as Stages["fetchLogo"],
    savedRegistration: async () => null,
    lookAtConsole: async () => ({ look: noLook("Not opened in tests."), image: null }),
    readGuide: (async () => null) as Stages["readGuide"],
    saveGuide: (async (g) => void savedGuides.push(g)) as Stages["saveGuide"],
    walkthrough: null,
  };
  const emit = (kind: RunEvent["kind"], message: string) => void events.push({ seq: events.length + 1, at: "", elapsedMs: 0, kind, message });
  const run = () => withMeter(new RunMeter(3.5, "test"), () => execute(record, emit, { name: "Aftertales", website: SITE, docsUrlGuess: null, typed: "aftertales" }, stages));
  return { run, log, events };
}

test("the searchers found nothing on the provider's own site: no writer and no checks, and the page lists what was checked", async () => {
  const t = setup((ctx) => {
    ctx.pageReads.push(read(`${SITE}/`));
    // Two searchers checked the same address.
    for (let i = 0; i < 2; i++) ctx.endpointChecks.push({ url: `${SITE}/.well-known/openid-configuration`, status: 404, contentType: "application/json", bodyExcerpt: "", error: null, checkedAt: "" });
    const s = new FindingsStore(ctx);
    s.closures.set("alternate_methods", { question: "alternate_methods", status: "not_found", tried: [], verifiedTried: ["aftertales MCP server OR API", `${SITE}/`], note: "No API or MCP server is mentioned." });
    return s;
  });
  const g = await t.run();
  assert.deepEqual(t.log, [], "no writer, checker, correction, answer check or text check");
  assert.equal(g.status, "no_oauth");
  assert.equal(g.outcome, "no_oauth");
  assert.equal(g.steps.length, 0);
  assert.match(g.summary, /We found no OAuth, API or MCP server for Aftertales/);
  assert.equal(g.oauth.claim.evidence.label, "endpoint_checked", "the main claim is code's own check, not an unsourced statement");
  assert.equal(g.oauth.endpointClaims.length, 1, "one claim per address checked");
  assert.equal(g.searched?.length, 1);
  assert.equal(g.searched?.[0].question, "Other ways to connect: API keys, an MCP server, a partner programme");
  assert.deepEqual(g.searched?.[0].tried, ["aftertales MCP server OR API", `${SITE}/`]);
  const md = agentView(g, "https://example.test/guides/aftertales");
  assert.match(md, /# Aftertales: no OAuth app to register/);
  assert.match(md, /## What our searchers checked and did not find/);
  assert.match(md, /## Ways to get access\n\nNone was found\./);
  assert.doesNotMatch(md, /- Difficulty:|Hands-on time|### Ways our agents/);
  assert.doesNotMatch(md, /Your own app|client secret|click Allow|OAuth docs/);
});

test("the searchers found something: the writer runs as before", async () => {
  const t = setup((ctx) => {
    ctx.pageReads.push(read(`${SITE}/`));
    const s = new FindingsStore(ctx);
    s.findings.push(finding);
    return s;
  });
  await t.run();
  assert.deepEqual(t.log, ["writer"]);
});

test("the searchers could not read the provider's own site: the writer runs as before", async () => {
  const t = setup((ctx) => {
    ctx.pageReads.push(read(`${SITE}/`, false));
    return new FindingsStore(ctx);
  });
  await t.run();
  assert.deepEqual(t.log, ["writer"]);
});

test("a method's own time and cost: numbered on the page, always checked, and dropped when a page contradicts them", async () => {
  const { numberGuide, dropRemoved } = await import("../guide/references");
  const { requiredClaimIds } = await import("./checker");
  const g = JSON.parse(readFileSync(path.join("lib", "guide", "fixtures", "skyscanner.json"), "utf8")) as Guide;
  const base = g.alternateMethods![0].claims[0];
  const claim = (id: string, text: string) => ({ ...base, id, text });
  const m = { ...g.alternateMethods![0], readyToTest: { range: { min: null, max: 2, unit: "weeks" as const }, claim: claim("t1", "Applicants hear back within 2 weeks.") }, cost: { value: "Free", claim: claim("k1", "The Travel API is free.") } };
  const withValues = { ...g, alternateMethods: [m, ...g.alternateMethods!.slice(1)] } as Guide;
  const n = numberGuide(withValues);
  assert.ok(n.methodValueRefs[0].readyToTest && n.methodValueRefs[0].cost, "both carry a proof number");
  assert.equal(n.methodValueRefs[1].readyToTest, null, "a method without them has none");
  const ids = requiredClaimIds(withValues);
  assert.ok(ids.has("t1") && ids.has("k1"));
  const contradicted = { ...withValues, alternateMethods: [{ ...m, cost: { ...m.cost, claim: { ...m.cost.claim, removed: { reason: "A page states the opposite.", sourceUrl: null, quote: null } } } }] } as Guide;
  const out = dropRemoved(contradicted);
  assert.equal(out.guide.alternateMethods![0].cost, null);
  assert.ok(out.removed.some((r) => r.claim.id === "k1"));
  const md = agentView(withValues, "https://example.test/guides/skyscanner");
  assert.match(md, /Ready to test \(works with your own account\): Up to 2 weeks/);
  assert.match(md, /Cost: Free/);
});
