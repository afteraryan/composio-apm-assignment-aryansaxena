// Run with: npm test. The checks code does on the walkthrough agent's report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutRequest } from "./registration";
import { LoggedCallSchema, SignUpSchema, agentVerifiedSteps, methodStatuses, signUpReached, signUpOutcome, signUpStoppedAtStep, stagesOf, videoMoments, checkReport, createByCodeLine, stoppedAtStep, withoutCreateByCodeEchoes, type LoggedCall, type StepLine, type TryLine } from "./walkthrough";

const call = (id: string, tool: string, verdict?: string): LoggedCall => ({ id, at: "", tool, input: {}, output: "", ...(verdict ? { verdict } : {}) });
const step = (number: number, o: Partial<StepLine> = {}): StepLine => ({ number, title: `Step ${number}`, reached: "needs_account", guide: "cannot_tell", whatWasTried: "", whatHappened: "", difference: null, proof: [], ...o });

test("a clean report has no problems", () => {
  const steps = [step(1, { reached: "sign_in", proof: ["t1"] }), step(2)];
  assert.deepEqual(checkReport(steps, [], [call("t1", "look_at_page", "sign_in")], 2), []);
});

test("a missing step, an extra step and a repeated step are found", () => {
  const p = checkReport([step(1), step(1), step(3)], [], [], 2).map((x) => x.where);
  assert.ok(p.includes("step 2"));
  assert.ok(p.includes("step 3"));
  assert.ok(p.includes("step 1"));
});

test("proof must exist, and a try needs proof", () => {
  const p = checkReport([step(1, { reached: "opened", proof: ["t9"] }), step(2, { reached: "sign_in" })], [], [], 2);
  assert.equal(p.length, 2);
  assert.match(p[0].what, /does not exist: t9/);
  assert.match(p[1].what, /no proof/);
});

test("the guide cannot be wrong about a step that was not tried", () => {
  const p = checkReport([step(1, { reached: "needs_account", guide: "differs", difference: "x" })], [], [], 1);
  assert.match(p[0].what, /did not try/);
});

test("differs and adds need the difference; matches must not have one", () => {
  const c = [call("t1", "read_page")];
  const p = checkReport([step(1, { reached: "opened", guide: "differs", proof: ["t1"] }), step(2, { reached: "opened", guide: "matches", difference: "y", proof: ["t1"] })], [], c, 2);
  assert.match(p[0].what, /not what/);
  assert.match(p[1].what, /also gives a difference/);
});

test("code's page verdict overrules the agent on sign-in", () => {
  const c = [call("t1", "look_at_page", "opened"), call("t2", "look_at_page", "sign_in")];
  const p = checkReport([step(1, { reached: "sign_in", proof: ["t1"] }), step(2, { reached: "opened", proof: ["t2"] })], [], c, 2);
  assert.match(p[0].what, /code saw t1: opened/);
  assert.match(p[1].what, /code saw t2: sign_in/);
});

test("try lines are checked too", () => {
  const t: TryLine = { kind: "allow_page", target: "x", reached: "bot_check", guide: "cannot_tell", whatWasTried: "", whatHappened: "", difference: null, proof: [] };
  assert.equal(checkReport([], [t], [], 0)[0].where, "allow_page x");
});

test("the create-by-code line is written by code from the saved result", () => {
  const allowed = { ...withoutRequest("not_offered", null), result: "allowed" as const, endpoint: "https://a.example/register", mcpOnly: true };
  const l = createByCodeLine(allowed, "t2");
  assert.equal(l.reached, "opened");
  assert.equal(l.guide, "adds");
  assert.match(l.difference ?? "", /MCP server only/);
  assert.deepEqual(l.proof, ["t2"]);
  assert.equal(createByCodeLine(withoutRequest("not_offered", null), null).reached, "not_offered");
  const refused = { ...withoutRequest("not_offered", null), result: "refused" as const, status: 403 };
  assert.equal(createByCodeLine(refused, null).reached, "refused");
  assert.equal(createByCodeLine(withoutRequest("no_clear_answer", "request_failed"), null).reached, "no_answer");
  assert.match(createByCodeLine(refused, null).whatHappened, /403/);
});

test("the stopping step is the first that sign-in or a missing account stopped", () => {
  assert.equal(stoppedAtStep([step(2, { reached: "sign_in" }), step(1, { reached: "opened" })]), 2);
  assert.equal(stoppedAtStep([step(1, { reached: "opened" }), step(2, { reached: "provider_side" })]), null);
});

test("the writer is no longer asked who does each step", async () => {
  const { AGENT_SCHEMA } = await import("../agent/research");
  const s = JSON.stringify(AGENT_SCHEMA.schema);
  assert.ok(!s.includes('"agentNote"'));
  assert.ok(!s.includes('"who"'));
  assert.ok(!s.includes("agent_drafts"));
  assert.ok(s.includes('"customer_admin"'));
});

test("lessons from the first 12 walkthroughs: what code does not flag", () => {
  const c = [call("t1", "look_at_page", "unclear"), call("t2", "look_at_page", "opened"), call("t3", "look_at_page", "sign_in"), call("t4", "read_page")];
  const signUp: TryLine = { kind: "sign_up_page", target: "x", reached: "opened", guide: "cannot_tell", whatWasTried: "", whatHappened: "", difference: null, proof: ["t3"] };
  const steps = [
    step(1, { reached: "sign_in", proof: ["t1", "t2"] }), // code unsure about t1: the agent may be right (Zoom's sign-in page)
    step(2, { reached: "opened", proof: ["t4", "t3"] }), // a docs page opened, as well as a sign-in page (Calendly step 4)
  ];
  assert.deepEqual(checkReport(steps, [signUp], c, 2), []); // a sign-up form looks like sign-in to code (Slack, Stripe)
});

test("the agent's repeats of the create-by-code result are dropped", () => {
  const t = (proof: string[]): TryLine => ({ kind: "other_way", target: "x", reached: "opened", guide: "adds", whatWasTried: "", whatHappened: "", difference: "d", proof });
  assert.equal(withoutCreateByCodeEchoes([t(["t1"]), t(["t1", "t6"]), t(["t6"])], "t1").length, 2);
  assert.equal(withoutCreateByCodeEchoes([t(["t1"])], null).length, 1);
});

test("a step is agent verified only when our code or agent did its action and it worked", async () => {
  const { agentVerifiedSteps, createAppStep } = await import("./walkthrough");
  const steps = [{ title: "Create a developer account", role: "account" }, { title: "Create the Slack app", role: "create_app" }, { title: "Create the Composio auth config", role: "auth_config" }];
  assert.equal(createAppStep(steps), 2);
  assert.equal(createAppStep([{ title: "Create a project and enable the Gmail API" }]), null);
  const allowed = { result: "allowed", mcpOnly: false, endpoint: "https://x.example/register" };
  assert.deepEqual(agentVerifiedSteps({ steps, registration: allowed }).map((d) => d.step), [2]);
  assert.deepEqual(agentVerifiedSteps({ steps, registration: { ...allowed, mcpOnly: true } }), [], "an MCP-only app is a different app");
  assert.deepEqual(agentVerifiedSteps({ steps, registration: { ...allowed, result: "refused" } }), []);
  assert.deepEqual(agentVerifiedSteps({ steps, registration: null }), []);
});

test("each walkthrough call gets one plain line and a player decided by its tool", async () => {
  const { callLine } = await import("../agent/walkthrough-stage");
  const { playerOf } = await import("./walkthrough");
  const look: LoggedCall = { id: "t2", at: "", tool: "look_at_page", input: { url: "https://x.example/apps" }, output: "", verdict: "sign_in" };
  assert.equal(callLine(look), "Looked at https://x.example/apps: sign in");
  assert.equal(playerOf(look), "Browser");
  assert.equal(playerOf({ ...look, method: "  Allow   page " }), "Allow page");
  assert.equal(playerOf({ ...look, method: "Sign up" }), "Sign-up page", "code's own method names are kept for code");
  assert.equal(playerOf({ tool: "create_by_code_result" }), "Create by code");
});

test("the walkthrough is on unless GUIDE_WALKTHROUGH is off", async () => {
  const { walkthroughOn } = await import("../agent/walkthrough-stage");
  const before = process.env.GUIDE_WALKTHROUGH;
  delete process.env.GUIDE_WALKTHROUGH;
  assert.equal(walkthroughOn(), true);
  process.env.GUIDE_WALKTHROUGH = "off";
  assert.equal(walkthroughOn(), false);
  if (before === undefined) delete process.env.GUIDE_WALKTHROUGH;
  else process.env.GUIDE_WALKTHROUGH = before;
});

test("the sign-up outcome is decided by code", async () => {
  const { signUpOutcome } = await import("./walkthrough");
  const base = { stop: null, failure: null, agentOutcome: "account_created", finalUrl: "https://app.x.example/dashboard", startUrl: "https://x.example/signup" };
  assert.equal(signUpOutcome(base), "account_created");
  assert.equal(signUpOutcome({ ...base, finalUrl: "https://x.example/signup/verify" }), "account_created", "the agent's word stands, whatever the last address");
  assert.equal(signUpOutcome({ ...base, stop: { reason: "human_check" } }), "needs_person");
  assert.equal(signUpOutcome({ ...base, agentOutcome: "email_refused" }), "email_refused");
  assert.equal(signUpOutcome({ ...base, agentOutcome: null }), "failed");
});

test("an account our agent created verifies the account step; sign-up tools are their own player", async () => {
  const { agentVerifiedSteps, accountStep, playerOf } = await import("./walkthrough");
  const steps = [{ title: "Sign in to the developer console", role: "account" }, { title: "Create the app", role: "create_app" }];
  assert.equal(accountStep(steps), 1);
  assert.deepEqual(agentVerifiedSteps({ steps, walkthrough: { signUp: { outcome: "account_created" } } }).map((d) => d.step), [1]);
  assert.deepEqual(agentVerifiedSteps({ steps, walkthrough: { signUp: { outcome: "needs_person" } } }), []);
  assert.equal(playerOf({ tool: "type" }), "primary");
  assert.equal(playerOf({ tool: "look_at_page" }), "Browser");
});

test("a call keeps its own method only when the agent announced that route", async () => {
  const { withCurrentRules } = await import("./walkthrough-store");
  const { playerOf } = await import("./walkthrough");
  const c = (id: string, tool: string, extra: Partial<LoggedCall> = {}): LoggedCall => ({ id, at: "", tool, input: {}, output: "", ...extra });
  const w = {
    slug: "x", provider: "X", startedAt: "", durationMs: 0, model: "m", costUsd: 0, failure: null, summary: null, steps: [], tries: [], stoppedAtStep: null, problems: [],
    calls: [c("t1", "look_at_page", { method: "Console" }), c("t2", "new_route", { input: { name: "Sandbox page" } }), c("t3", "look_at_page", { method: "Sandbox page" })],
  };
  const out = withCurrentRules(w, 0).calls.map(playerOf);
  assert.deepEqual(out, ["Browser", "Browser", "Sandbox page"]);
});

test("each method gets one status from code: worked, blocked, neutral or failed", async () => {
  const { methodStatuses } = await import("./walkthrough");
  const c = (id: string, tool: string, extra: Partial<LoggedCall> = {}): LoggedCall => ({ id, at: "", tool, input: {}, output: "", ...extra });
  const w = {
    stoppedAtStep: 2, steps: [], tries: [],
    calls: [c("t1", "create_by_code_result"), c("t2", "look_at_page", { verdict: "opened" }), c("t3", "look_at_page", { verdict: "sign_in" })],
    signUp: { startUrl: "", outcome: "needs_person" as const, stop: { reason: "human_check" as const, text: "" }, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [] },
  };
  const out = methodStatuses({ registration: { result: "allowed", mcpOnly: true }, walkthrough: w });
  assert.deepEqual(out.map((m) => [m.name, m.status, m.label]), [
    ["primary", "blocked", "Blocked: a human check"],
    ["Create by code", "worked", "Worked: MCP server only"],
    ["Browser", "blocked", "Blocked: sign-in at step 2"],
  ]);
  const airtable = methodStatuses({ registration: { result: "allowed", mcpOnly: false }, walkthrough: { ...w, stoppedAtStep: null, calls: [c("t2", "read_page")], signUp: { ...w.signUp, outcome: "email_refused", stop: null } } });
  assert.deepEqual(airtable.map((m) => m.label), ["Blocked: test email refused", "App created", "Checked 1 page"]);
});

test("an app our agent registered marks the account and the create-the-app steps, and its method says so", async () => {
  const { agentVerifiedSteps, methodStatuses, signUpOutcome } = await import("./walkthrough");
  assert.equal(signUpOutcome({ stop: null, failure: null, agentOutcome: "app_created", finalUrl: "https://x.example/signup", startUrl: "" }), "app_created");
  const steps = [{ title: "Create a developer account", role: "account" }, { title: "Register the OAuth app", role: "create_app" }];
  const g = { steps, registration: null, walkthrough: { signUp: { outcome: "app_created" } } };
  assert.deepEqual(agentVerifiedSteps(g).map((d) => [d.step, d.how]), [
    [1, "Our agent made its own test account, so this step can be done without help. You still use your own account."],
    [2, "Our agent did this step in its own test account, so it can be done without help. You still do it in your own account."],
  ]);
  assert.match(agentVerifiedSteps({ ...g, provider: { name: "Typeform" } })[1].how, /your own Typeform account\.$/);
  const su = { startUrl: "", outcome: "app_created" as const, stop: null, summary: null, emailsReceived: 1, emailLinksOpened: 1, finalUrl: null, costUsd: null, failure: null, calls: [] };
  assert.deepEqual(methodStatuses({ registration: null, walkthrough: { stoppedAtStep: null, steps: [], tries: [], calls: [], signUp: su } })[0], { name: "primary", status: "worked", label: "App registered" });
});

test("a saved guide keeps the key moment marks and code's app finding", () => {
  const call = LoggedCallSchema.parse({ id: "s9", at: "2026-12-12T00:00:00Z", tool: "left_click", input: {}, output: "Clicked.", screenshot: "s9.jpg", key: "App registered" });
  assert.equal(call.key, "App registered");
  const s = SignUpSchema.parse({ startUrl: "https://x.dev", outcome: "app_created", stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, appCreatedAt: "s9", agentOutcome: "account_created", calls: [call] });
  assert.equal(s.appCreatedAt, "s9");
  assert.equal(s.agentOutcome, "account_created");
  assert.equal(s.calls[0].key, "App registered");
});

test("each key moment gets its place in the method's video and the step it proves", () => {
  const steps = [{ title: "Sign up for a developer account", role: "account" }, { title: "Create the app", role: "create_app" }, { title: "Copy the keys" }];
  const t0 = Date.parse("2026-12-12T10:00:00Z");
  const calls = [
    { id: "s1", at: "2026-12-12T10:00:05Z" },
    { id: "s2", at: "2026-12-12T10:00:30Z", key: "Account created" },
    { id: "s3", at: "2026-12-12T10:02:00Z", key: "App registered" },
    { id: "s4", at: "2026-12-12T10:09:00Z", key: "A person is needed here" },
  ];
  assert.deepEqual(videoMoments(calls, { startedAtMs: t0, durationMs: 300_000 }, steps), [
    { callId: "s2", key: "Account created", atMs: 30_000, step: 1 },
    { callId: "s3", key: "App registered", atMs: 120_000, step: 2 },
    { callId: "s4", key: "A person is needed here", atMs: 300_000, step: null },
  ]);
});

test("what our agent did, stage by stage: matched to a guide step by proof or by most of its accepted steps, else a gap", () => {
  const steps = [{ title: "Open Developer Apps in Typeform" }, { title: "Register the app", role: "create_app" }, { title: "Copy the client ID" }];
  const at = (s: number) => new Date(Date.parse("2026-12-12T10:00:00Z") + s * 1000).toISOString();
  const calls = [
    { id: "s1", at: at(5), stage: "Sign up", screenshot: "s1.jpg" },
    { id: "s2", at: at(10), stage: "sign  up", screenshot: "s2.jpg", after: "s2-after.jpg" },
    { id: "s3", at: at(20), stage: "Verify email", key: "Email verified", screenshot: "s3.jpg" },
    { id: "s4", at: at(30), stage: "Open developer apps", step: 1, screenshot: "s4.jpg" },
    { id: "s5", at: at(40), stage: "Register app", step: 1, screenshot: "s5.jpg" },
    { id: "s6", at: at(50), stage: "Register app", key: "App registered", screenshot: "s6.jpg", after: "s6-after.jpg" },
    { id: "s7", at: at(55) },
  ];
  const got = stagesOf(calls, "Sign up", { startedAtMs: Date.parse("2026-12-12T10:00:00Z"), durationMs: 60_000 }, steps);
  assert.deepEqual(got.map((s) => [s.name, s.step, s.callIds.join(","), s.screenshot, s.atMs]), [
    ["Sign up", null, "s1,s2", "s2-after.jpg", 10_000],
    ["Verify email", null, "s3", "s3.jpg", 20_000],
    ["Open developer apps", 1, "s4", "s4.jpg", 30_000],
    ["Register app", 2, "s5,s6", "s6-after.jpg", 50_000],
  ]);
});
test("where code stopped the sign-up agent: the step of the stage it was in, else the account step", () => {
  const steps = [{ title: "Sign up for an account", role: "account" }, { title: "Open Developer Apps" }, { title: "Register the app", role: "create_app" }];
  const call = (id: string, extra: Record<string, unknown> = {}) => ({ id, at: "2026-12-12T10:00:00Z", tool: "left_click", input: {}, output: "", ...extra });
  const signUp = (calls: ReturnType<typeof call>[], stop = true, outcome: "needs_person" | "blocked" | "stuck" = "needs_person") => ({ startUrl: "https://x.dev", outcome, stop: stop ? { reason: "human_check" as const, text: "a CAPTCHA" } : null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls });
  const stages = [{ name: "Sign up", step: 1, callIds: ["s1"], screenshot: null, method: "Sign up", atMs: null }, { name: "Register app", step: 3, callIds: ["s2", "s3"], screenshot: null, method: "Sign up", atMs: null }];
  assert.equal(signUpStoppedAtStep({ signUp: signUp([call("s1", { stage: "Sign up" }), call("s3", { stage: "register  app", key: "A person is needed here" })]), stages }, steps), 3);
  assert.equal(signUpStoppedAtStep({ signUp: signUp([call("s1", { key: "A person is needed here" })]), stages }, steps), 1);
  assert.equal(signUpStoppedAtStep({ signUp: signUp([call("s1")], false, "stuck"), stages }, steps), null);
  // The agent reported the block itself (code saw no stop): the step of its last action's stage.
  assert.equal(signUpStoppedAtStep({ signUp: signUp([call("s1", { stage: "Sign up" }), call("s2", { stage: "Register app" })], false, "blocked"), stages }, steps), 3);
});
test("the agent's own label says what stopped it, under a category code maps from its outcome", () => {
  const base = { stop: null, failure: null, finalUrl: null, startUrl: "https://x.dev" };
  assert.equal(signUpOutcome({ ...base, agentOutcome: "needs_person" }), "needs_person");
  assert.equal(signUpOutcome({ ...base, agentOutcome: "blocked_by_site" }), "blocked");
  const su = (outcome: "needs_person" | "blocked" | "stuck", label: string | null, stop: { reason: "phone"; text: string } | null = null) => ({ startUrl: "https://x.dev", outcome, label, stop, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [] });
  const status = (s: ReturnType<typeof su>) => methodStatuses({ walkthrough: { signUp: s, steps: [], tries: [], calls: [], stoppedAtStep: null } })[0];
  assert.deepEqual(status(su("blocked", "Access denied by the site")), { name: "primary", status: "blocked", label: "Blocked: Access denied by the site" });
  assert.deepEqual(status(su("needs_person", "Robot check: picture puzzle")), { name: "primary", status: "blocked", label: "Blocked: Robot check: picture puzzle" });
  assert.equal(status(su("needs_person", "anything", { reason: "phone", text: "a phone field" })).label, "Blocked: a phone number", "code's own reason wins when code stopped it");
  assert.deepEqual(status(su("stuck", "Continue button did nothing")), { name: "primary", status: "failed", label: "Did not work: Continue button did nothing" });
});
test("what the agent reached and what stopped it are two facts: the account step is done, and the result says both", () => {
  const su = (outcome: "stuck" | "blocked" | "failed" | "needs_person", label: string | null, keys: string[]) => ({ startUrl: "https://x.dev", outcome, label, stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: keys.map((key, i) => ({ id: `s${i + 1}`, at: "2026-12-12T00:00:00Z", tool: "left_click", input: {}, output: "", key })) });
  const status = (s: ReturnType<typeof su>) => methodStatuses({ walkthrough: { signUp: s, steps: [], tries: [], calls: [], stoppedAtStep: null } })[0];
  const fakturoid = su("blocked", "API disabled, no OAuth app form", ["Email verified", "Account created"]);
  assert.deepEqual([...signUpReached(fakturoid)], ["Email verified", "Account created"]);
  assert.deepEqual(status(fakturoid), { name: "primary", status: "worked", label: "Account created, then blocked: API disabled, no OAuth app form" });
  const steps = [{ title: "Sign up for a Fakturoid account", role: "account" }, { title: "Register the app", role: "create_app" }];
  assert.deepEqual(agentVerifiedSteps({ steps, walkthrough: { signUp: fakturoid } }).map((d) => d.step), [1], "the account step is done by code's proof");
  assert.deepEqual(status(su("stuck", "No OAuth app settings", ["Account created"])), { name: "primary", status: "worked", label: "Account created, then did not work: No OAuth app settings" });
  assert.deepEqual(status(su("needs_person", "Robot check", [])), { name: "primary", status: "blocked", label: "Blocked: Robot check" });
  assert.deepEqual(status(su("failed", null, [])), { name: "primary", status: "neutral", label: "Not tested" });
  assert.ok(signUpReached({ outcome: "app_created", calls: [] }).has("Account created"), "an app implies the account, also in older guides");
});

test("each way has its own result: a stop closes one way, the others go on, and a listed way never reached says why", () => {
  const c = (id: string, extra: Partial<LoggedCall> = {}): LoggedCall => ({ id, at: "2026-12-12T00:00:00Z", tool: "left_click", input: {}, output: "", ...extra });
  const captcha = { reason: "human_check" as const, text: "a CAPTCHA is on the page" };
  const signUp = SignUpSchema.parse({
    startUrl: "https://miro.com",
    outcome: "needs_person",
    stop: captcha,
    wayStops: { "primary": captcha, "Partner program": { reason: "phone", text: "a phone field" } },
    notTried: [{ name: "Sandbox OAuth app", reason: "the time ran out" }],
    summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null,
    appCreatedAt: "s6",
    calls: [c("s1"), c("s2", { key: "A person is needed here" }), c("s3", { method: "Partner program", key: "A person is needed here" }), c("s4", { method: "Developer portal" }), c("s5", { method: "Developer portal", key: "Account created" }), c("s6", { method: "Developer portal", key: "App registered" })],
  });
  assert.deepEqual(signUp.wayStops?.["Partner program"], { reason: "phone", text: "a phone field" }, "the saved shape keeps every way's stop");
  assert.deepEqual(signUp.notTried, [{ name: "Sandbox OAuth app", reason: "the time ran out" }]);
  const out = methodStatuses({ walkthrough: { signUp, steps: [], tries: [], calls: [], stoppedAtStep: null } });
  assert.deepEqual(out.map((m) => [m.name, m.status, m.label]), [
    ["primary", "blocked", "Blocked: a human check"],
    ["Partner program", "blocked", "Blocked: a person is needed"],
    ["Developer portal", "worked", "App registered"],
    ["Sandbox OAuth app", "neutral", "Not tried: the time ran out"],
  ]);
  // A way code closed shows blocked from its saved stop too, even when its stop call has no mark.
  const noMark = { ...signUp, calls: signUp.calls.map((x) => (x.id === "s3" ? { ...x, key: undefined } : x)) };
  assert.equal(methodStatuses({ walkthrough: { signUp: noMark, steps: [], tries: [], calls: [], stoppedAtStep: null } })[1].label, "Blocked: a person is needed");
  // The main way's stop gives the step; another way's mark does not.
  const steps = [{ title: "Create a Miro account", role: "account" }, { title: "Open the developer portal" }];
  assert.equal(signUpStoppedAtStep({ signUp: { ...signUp, calls: [c("s3", { method: "Partner program", key: "A person is needed here", stage: "Portal" }), c("s2", { key: "A person is needed here" })] }, stages: [{ name: "Portal", step: 2, callIds: ["s3"], screenshot: null, method: "Partner program", atMs: null }] }, steps), 1);
  // Older guides have neither field.
  assert.equal(SignUpSchema.parse({ ...signUp, wayStops: undefined, notTried: undefined }).notTried, undefined);
  assert.deepEqual(methodStatuses({ walkthrough: { signUp: { ...signUp, notTried: [{ name: "Sandbox OAuth app", reason: "" }] }, steps: [], tries: [], calls: [], stoppedAtStep: null } }).at(-1)?.label, "Not tried");
});

test("the one agent: its step check proves lines with navigate verdicts, and its methods get their own statuses", () => {
  const nav = (id: string, verdict: string, method?: string): LoggedCall => ({ ...call(id, "navigate", verdict), ...(method ? { method } : {}) });
  const calls = [nav("s1", "sign_in", "Browser"), nav("s2", "opened", "Browser"), { ...call("s3", "register_app"), method: "MCP server" }, { ...call("s4", "left_click"), method: "Slow one" }];
  assert.deepEqual(checkReport([step(1, { reached: "sign_in", proof: ["s1"] })], [], calls, 1), []);
  assert.match(checkReport([step(1, { reached: "sign_in", proof: ["s2"] })], [], calls, 1).map((p) => p.what).join(), /code saw s2: opened/);
  const signUp = SignUpSchema.parse({ startUrl: "https://x.dev", outcome: "account_created", stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, timeUp: ["Slow one"], calls });
  const out = methodStatuses({ registration: { result: "allowed", mcpOnly: true }, walkthrough: { signUp, steps: [], tries: [], calls: [], stoppedAtStep: 2 } });
  assert.deepEqual(
    out.map((m) => [m.name, m.status, m.label]),
    [
      ["primary", "worked", "Account created"],
      ["Browser", "blocked", "Blocked: sign-in at step 2"],
      ["Slow one", "neutral", "Not finished: time ran out"],
      ["Create by code", "worked", "Worked: MCP server only"],
    ],
    "code's request is one Create by code status, not a method of the agent's calls",
  );
});

test("code's app counts for the guide's create-the-app step only when the agent asked for it on the guide's own route", () => {
  const steps = [{ title: "Sign up for an account", role: "account" }, { title: "Create the app", role: "create_app" }];
  const r = { result: "allowed", mcpOnly: false, endpoint: "https://auth.acme.com/register" };
  assert.deepEqual(agentVerifiedSteps({ steps, registration: { ...r, method: "Sign up" } }).map((d) => d.step), [2]);
  assert.deepEqual(agentVerifiedSteps({ steps, registration: { ...r, method: "Dynamic registration" } }), []);
});

test("a method the agent reported on but never acted on is in the method list, with the agent's result", () => {
  const signUp = SignUpSchema.parse({ startUrl: "https://x.dev", outcome: "needs_person", stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [] });
  const out = methodStatuses({ walkthrough: { signUp, steps: [], tries: [], calls: [], stoppedAtStep: null, methodResults: [
    { name: "main", status: "blocked", reason: "CAPTCHA.", extras: [], proof: [] },
    { name: "Install app and get OAuth token", status: "not_tried", reason: "It needs an account.", extras: [], proof: [] },
  ] } });
  assert.deepEqual(out.find((m) => m.name === "Install app and get OAuth token"), { name: "Install app and get OAuth token", status: "neutral", label: "Not tried" });
  assert.equal(out.filter((m) => /main/i.test(m.name)).length, 0, "the main method is Sign up, never listed again");
});

test("older guides get their steps' roles once on load; new guides keep the writer's roles", async () => {
  const { rolesForOlderSteps } = await import("./store");
  const old: Record<string, unknown>[] = [{ title: "Create a developer account" }, { title: "Create the Slack app" }, { title: "Create the Composio auth config", composioRole: "auth_config" }];
  rolesForOlderSteps(old);
  assert.deepEqual(old.map((s) => s.role), ["account", "create_app", "auth_config"]);
  const fresh: Record<string, unknown>[] = [{ title: "Create the Slack app", role: null }, { title: "Open the settings", role: "create_app" }];
  rolesForOlderSteps(fresh);
  assert.deepEqual(fresh.map((s) => s.role), [null, "create_app"], "a guide with roles is left as the writer wrote it");
});

test("a primary method that never acted gets no status, not a red 'did not work' (Goibibo, 13 December 2026)", () => {
  const call = (id: string, method: string) => ({ id, tool: "navigate", input: { url: "https://publicapis.io/goibibo-api", method: 2 }, method, output: "ok", at: "2026-12-13T10:50:00.000Z" });
  const walkthrough = {
    steps: [],
    tries: [],
    calls: [],
    stoppedAtStep: null,
    signUp: { outcome: "stuck", label: null, calls: [call("s1", "Legacy search API"), call("s2", "Legacy search API")] },
    methodResults: [{ name: "Legacy search API", status: "blocked", reason: "the site could not be reached" }],
  } as unknown as Parameters<typeof methodStatuses>[0]["walkthrough"];
  const out = methodStatuses({ registration: null, walkthrough });
  assert.ok(!out.some((m) => m.name === "primary"), JSON.stringify(out));
});
