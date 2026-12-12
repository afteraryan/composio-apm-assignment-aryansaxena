// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkText, parseInline } from "./inline";
import { SESSION_CODE_TITLE, composioConnects, displayOrder, sessionSamples, toolkitSlugOf, withSessionCodeStep } from "./session-code";
import { ownCodeProblems, ownCodeWarnings, sentenceCount, stepProblems } from "./step-rules";
import type { ComposioAnswer, GuideStep } from "./schema";

// ---------------- inline markup ----------------

test("parses bold names, example labels, links and plain text", () => {
  assert.deepEqual(parseInline("Click **Create App**, add `chat:write`, then open [the console](https://api.slack.com/apps)."), [
    { kind: "text", text: "Click " },
    { kind: "bold", text: "Create App" },
    { kind: "text", text: ", add " },
    { kind: "example", text: "chat:write" },
    { kind: "text", text: ", then open " },
    { kind: "link", text: "the console", url: "https://api.slack.com/apps" },
    { kind: "text", text: "." },
  ]);
});

test("a bare web address becomes a link without the scheme and the final full stop", () => {
  assert.deepEqual(parseInline("Open https://api.slack.com/apps."), [
    { kind: "text", text: "Open " },
    { kind: "link", text: "api.slack.com/apps", url: "https://api.slack.com/apps" },
    { kind: "text", text: "." },
  ]);
  assert.equal(linkText("https://www.example.com/"), "example.com");
});

test("text without markup is one plain part; a single star or backtick stays text", () => {
  assert.deepEqual(parseInline("Plain text, 5 * 3 and a ` mark."), [{ kind: "text", text: "Plain text, 5 * 3 and a ` mark." }]);
  assert.deepEqual(parseInline(""), []);
});

test("an address inside an example label is not turned into a link", () => {
  assert.deepEqual(parseInline("for example `https://example.com/cb`"), [
    { kind: "text", text: "for example " },
    { kind: "example", text: "https://example.com/cb" },
  ]);
});

// ---------------- session code samples ----------------

test("session samples match Composio's docs, with the toolkit slug swapped in", () => {
  const [py, ts, api] = sessionSamples("slack");
  assert.deepEqual([py.label, ts.label, api.label], ["Python", "TypeScript", "API"]);
  assert.equal(
    py.code,
    `import asyncio
from composio import AsyncComposio

async def main():
    async with AsyncComposio() as composio:
        session = await composio.create(
            user_id="user_123",
            auth_configs={"slack": "ac_your_slack_config"},
        )

asyncio.run(main())`,
  );
  assert.equal(
    ts.code,
    `import { Composio } from "@composio/core";

const composio = new Composio();
const session = await composio.create("user_123", {
  authConfigs: { slack: "ac_your_slack_config" },
});`,
  );
  assert.equal(
    api.code,
    `curl -X POST https://backend.composio.dev/api/v3.1/tool_router/session \\
  -H "x-api-key: $COMPOSIO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "user_id": "user_123",
    "auth_configs": {"slack": "ac_your_slack_config"}
  }'`,
  );
  assert.match(sessionSamples("gmail")[1].code, /authConfigs: \{ gmail: "ac_your_gmail_config" \}/);
  assert.match(sessionSamples("google-ads")[1].code, /authConfigs: \{ "google-ads": "ac_your_google_ads_config" \}/);
});

test("toolkit slug comes from the toolkit page URL", () => {
  assert.equal(toolkitSlugOf({ toolkitUrl: "https://docs.composio.dev/toolkits/slack" }), "slack");
  assert.equal(toolkitSlugOf({ toolkitUrl: "https://docs.composio.dev/toolkits/managed-auth" }), null);
  assert.equal(toolkitSlugOf({ toolkitUrl: null }), null);
});

// ---------------- adding the session code step ----------------

const claimFree = { claims: [], images: [], draft: null, agentNote: null, commonMistake: null, condition: null, costText: null, timeText: null, time: null, url: null };
const step = (title: string, stage: GuideStep["stage"], extra: Partial<GuideStep> = {}): GuideStep => ({
  ...claimFree,
  title,
  stage,
  owner: "agent",
  details: "",
  actions: [],
  clicks: [{ text: "Click **Go**.", paste: null }],
  why: null,
  finishedWhen: "done.",
  role: null,
  ...extra,
});
const composio = (managedOAuth: "yes" | "no", toolkitUrl: string | null) =>
  ({ managedOAuth, toolkitUrl, relatedToolkits: [], answer: "", reasonsForOwnApp: [] }) as unknown as ComposioAnswer;

test("the code step is the last step of Part 1, and the auth config step points to it", () => {
  const steps = [
    step("Sign in", "build"),
    step("Apply for review", "launch"),
    step("Create the Composio auth config", "build", { role: "auth_config" }),
    step("Connect your own account", "build"),
  ];
  const out = withSessionCodeStep({ steps, composio: composio("yes", "https://docs.composio.dev/toolkits/slack"), provider: { name: "Slack" } as never }, "Slack");
  assert.deepEqual(
    out.map((s) => s.title),
    ["Sign in", "Create the Composio auth config", "Connect your own account", SESSION_CODE_TITLE, "Apply for review"],
  );
  const code = out[3];
  assert.deepEqual(code.sessionCode, { toolkit: "slack" });
  assert.equal(code.finishedWhen, "a new user who connects Slack sees your app's name on the consent screen, not Composio's.");
  assert.equal(code.commonMistake, "Accounts connected before this change keep using the old config. Reconnect them.");
  assert.match(code.clicks[0].text, /Replace `ac_your_slack_config` with your ID from step 2\./);
  assert.match(code.why!, /shared Slack app/);
  assert.equal(out[1].finishedWhen, "the auth config is listed with an ID that starts with `ac_`. Copy that ID; you need it in step 4.");
  // Running it again does not add a second code step.
  const again = withSessionCodeStep({ steps: out, composio: composio("yes", "https://docs.composio.dev/toolkits/slack"), provider: { name: "Slack" } as never }, "Slack");
  assert.equal(again.filter((s) => s.sessionCode).length, 1);
});

test("no code step when Composio cannot connect the provider", () => {
  const steps = [step("Sign in", "build")];
  const out = withSessionCodeStep({ steps, composio: composio("no", null), provider: { name: "Mercury" } as never }, "Mercury");
  assert.equal(out.length, 1);
  assert.equal(composioConnects(composio("no", "https://docs.composio.dev/toolkits/xero")), true);
  assert.equal(composioConnects(composio("no", null)), false);
});

test("display order puts steps by stage and keeps their order inside a stage", () => {
  assert.deepEqual(
    displayOrder([step("b1", "beta"), step("a1", "build"), step("l1", "launch"), step("a2", "build")]).map((s) => s.title),
    ["a1", "a2", "b1", "l1"],
  );
});

// ---------------- step writing rules ----------------

test("step rules find missing clicks, a missing Finished when, short Google scopes and Composio picture links", () => {
  const problems = stepProblems(
    [
      { title: "A", owner: "agent", clicks: [], finishedWhen: "x" },
      { title: "B", owner: "you", clicks: [{ text: "Add `gmail.send`.", paste: "gmail.readonly" }], finishedWhen: null },
      { title: "C", owner: "provider", clicks: [], finishedWhen: "approved." },
      { title: "D", owner: "agent", clicks: [{ text: "See [screens](https://docs.composio.dev/toolkits/slack).", paste: null }], finishedWhen: "x" },
      { title: "Pass the ID in your code", owner: "agent", clicks: [{ text: "x", paste: null }], finishedWhen: "x" },
    ],
    { composioConnects: true },
  );
  assert.equal(problems.length, 5);
  assert.match(problems[0], /Step 1 .* no clicks/);
  assert.match(problems[1], /Step 2 .* no finishedWhen/);
  assert.match(problems[2], /gmail\.readonly, gmail\.send/);
  assert.match(problems[3], /Composio toolkit page/);
  assert.match(problems[4], /Leave it out/);
});

test("a click with a paste value holds one action; 'this form' is flagged", () => {
  assert.equal(sentenceCount("Paste this redirect URL and click **Add**:"), 1);
  assert.equal(sentenceCount("Under **Redirect URLs**, click **Add New Redirect URL**. Paste this redirect URL, click **Add**, then **Save URLs**:"), 2);
  assert.equal(sentenceCount("Paste the scope, e.g. this one:"), 1);
  const problems = stepProblems(
    [
      { title: "A", owner: "agent", clicks: [{ text: "Click **Add**. Paste this URL:", paste: "https://x.example/cb" }], finishedWhen: "x" },
      { title: "B", owner: "you", clicks: [{ text: "Click the **this form** link.", paste: null }], finishedWhen: "x" },
      { title: "C", owner: "agent", clicks: [{ text: "Click **Save**. Then click **Done**.", paste: null }], finishedWhen: "x" },
    ],
    { composioConnects: true },
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /Step 1 .* more than one action/);
  assert.match(problems[1], /Step 2 .* "this form"/);
});

test("a step that needs a test user before test users are added is flagged", () => {
  const s = (title: string, text: string) => ({ title, owner: "you", clicks: [{ text, paste: null }], finishedWhen: "x" });
  const bad = stepProblems([s("Connect your own account", "Sign in with a Google account listed as a test user."), s("Add test users", "Click **Add users**.")], { composioConnects: true });
  assert.equal(bad.length, 1);
  assert.match(bad[0], /Step 1 .* test users are added later, in step 2/);
  const good = stepProblems([s("Add yourself as a test user", "Click **Add users**."), s("Connect your own account", "Sign in with an account listed as a test user.")], { composioConnects: true });
  assert.deepEqual(good, []);
});

test("full Google scope URLs pass the step rules", () => {
  const ok = stepProblems([{ title: "Scopes", owner: "agent", clicks: [{ text: "Paste:", paste: "https://www.googleapis.com/auth/gmail.send" }], finishedWhen: "x" }], { composioConnects: true });
  assert.deepEqual(ok, []);
});

test("own-code guides are sent back for the OAuth URLs only when code found them; otherwise it is a warning", () => {
  const urls = ["https://example.com/oauth/authorize", "https://example.com/oauth/token"];
  const none = [{ title: "Request access", owner: "you", clicks: [{ text: "Open [the form](https://example.com/form).", paste: null }], finishedWhen: "x" }];
  const own = { ownCode: true, oauthSupported: true };
  // Code found the metadata: a missing URL sends the answer back and is named.
  assert.match(ownCodeProblems(none, { ...own, authUrls: urls }).join(), /oauth\/authorize and https:\/\/example\.com\/oauth\/token/);
  const one = [{ ...none[0], clicks: [{ text: "Authorize URL:", paste: urls[0] }] }];
  assert.match(ownCodeProblems(one, { ...own, authUrls: urls }).join(), /oauth\/token/);
  const both = [{ ...none[0], clicks: [{ text: "Authorize URL:", paste: urls[0] }, { text: "Token URL:", paste: urls[1] }] }];
  assert.deepEqual(ownCodeProblems(both, { ...own, authUrls: urls }), []);
  // Code found nothing: never a send-back, only a warning when no step gives any URL.
  assert.deepEqual(ownCodeProblems(none, own), []);
  assert.equal(ownCodeWarnings(none, own).length, 1);
  assert.deepEqual(ownCodeWarnings(one, own), []);
  assert.deepEqual(ownCodeWarnings(none, { ...own, authUrls: urls }), []);
  assert.deepEqual(ownCodeProblems(none, { ...own, ownCode: false, authUrls: urls }), []);
});

test("the auth config step may leave finishedWhen empty: code writes it", () => {
  const step = { title: "Create the Composio auth config", owner: "agent", clicks: [{ text: "Click **Create**.", paste: null }], finishedWhen: "" };
  assert.deepEqual(stepProblems([{ ...step, role: "auth_config" }], { composioConnects: true }), []);
  assert.match(stepProblems([step], { composioConnects: true }).join(), /no finishedWhen/);
});
