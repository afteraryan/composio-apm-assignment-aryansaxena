// Run with: npm test. Alternate methods: what the docs say and what our agent and code found, kept apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createByCodeTarget, methodHints, methodId, methodsFromWriter, methodsView, sameSite, type StoredMethod } from "./alternate-methods";
import { cleanExtras, extraText, shownType } from "./extras";
import type { RegistrationCheck } from "./registration";
import { AgentGuideSchema, GuideSchema, type Guide } from "./schema";
import type { AgentMethodResult, SignUp } from "./walkthrough";

const writer = (name: string, where: string, more: Partial<Parameters<typeof methodsFromWriter>[0][number]> = {}) => ({
  name,
  description: `${name} gives access.[[1]]`,
  where,
  extras: [] as { label: string; type: string; value: string }[],
  claims: [{ text: `${name} exists`, sourceUrl: null, quote: null, endpointUrl: null }],
  ...more,
});
const methods = (...list: ReturnType<typeof writer>[]): StoredMethod<unknown>[] => methodsFromWriter(list);

const reg = (over: Partial<RegistrationCheck> = {}): RegistrationCheck => ({
  result: "allowed",
  reason: null,
  addresses: [],
  checkedAt: "2026-12-12T00:00:00.000Z",
  metadataUrl: "https://auth.acme.example/.well-known/oauth-authorization-server",
  endpoint: "https://auth.acme.example/oauth/register",
  status: 201,
  message: null,
  redirectUri: "https://backend.composio.dev/api/v3/toolkits/auth/callback",
  mcpOnly: false,
  deleted: true,
  ...over,
});
const call = (id: string, method?: string, key?: string, tool = "left_click") => ({ id, at: "2026-12-12T00:00:00Z", tool, input: {}, output: "", ...(method ? { method } : {}), ...(key ? { key } : {}) });
const signUp = (over: Partial<SignUp> = {}): SignUp => ({ startUrl: "https://acme.example", outcome: "stuck", stop: null, summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure: null, calls: [], ...over });

test("a method's id is a short slug of its name, unique in the guide; its extra fields are cleaned", () => {
  const taken = new Set<string>();
  assert.equal(methodId("Personal access token", taken), "personal-access-token");
  assert.equal(methodId("Personal access token!", taken), "personal-access-token-2");
  assert.equal(methodId("  ", taken), "method");
  const list = methods(
    writer("MCP server", "https://mcp.acme.example"),
    writer("MCP  server ", "npx acme-mcp", { extras: [{ label: " Needs ", type: "LIST", value: "an account\na review" }, { label: "needs", type: "text", value: "again" }, { label: "Empty", type: "text", value: " " }] }),
  );
  assert.deepEqual(list.map((m) => [m.id, m.name, m.where]), [
    ["mcp-server", "MCP server", "https://mcp.acme.example"],
    ["mcp-server-2", "MCP server", "npx acme-mcp"],
  ]);
  assert.deepEqual(list[1].extras, [{ label: "Needs", type: "list", value: "an account\na review" }], "each label once, empty values dropped");
  assert.deepEqual(list[0].claims, [{ text: "MCP server exists", sourceUrl: null, quote: null, endpointUrl: null }], "each method keeps its own claims");
});

test("extra fields of a type code does not know are kept and shown as text", () => {
  assert.equal(shownType({ type: "yes_no" }), "yes_no");
  assert.equal(shownType({ type: "colour" }), "text");
  assert.deepEqual(cleanExtras([{ label: "Shade", type: "colour", value: "blue" }]), [{ label: "Shade", type: "colour", value: "blue" }]);
  assert.equal(extraText({ label: "Steps", type: "list", value: "one\ntwo" }), "one, two");
  assert.equal(extraText({ label: "Free", type: "yes_no", value: "True" }), "yes");
});

test("the same site is the same host or the same registrable domain, never a command", () => {
  assert.ok(sameSite("https://developers.acme.example/apps", "https://auth.acme.example/oauth/register"));
  assert.ok(!sameSite("https://other.example/x", "https://auth.acme.example/y"));
  assert.ok(!sameSite("npx acme-cli apps create", "https://auth.acme.example/y"));
  assert.ok(!sameSite("https://a.github.io/x", "https://b.github.io/y"), "a shared host is nobody's own domain");
});

test("guides from before alternate methods have none in the view", () => {
  assert.deepEqual(methodsView({ registration: reg() }), []);
});

test("code's registration request goes to the method the agent named when it asked for it", () => {
  const list = methods(writer("Personal token", "https://acme.example/tokens"), writer("Register by API", "https://developers.acme.example/register-apps"));
  assert.deepEqual(createByCodeTarget(list, reg({ method: "register by api" })), { id: "register-by-api" });
  assert.equal(createByCodeTarget(list, reg({ method: "Sign up" })), null, "the main method is the guide's own route");
  assert.deepEqual(createByCodeTarget(list, reg({ method: "Dynamic registration" })), { add: "Dynamic registration" }, "a name that matches no method becomes its own method");
  const view = methodsView({ alternateMethods: list, registration: reg({ method: "Register by API" }) });
  assert.deepEqual(view.map((m) => [m.id, m.result.status, m.result.label, m.result.by]), [
    ["register-by-api", "worked", "App created", "code"],
    ["personal-token", "not_tried", "Not tried", null],
  ]);
  assert.deepEqual(view[0].result.createByCode, {
    request: { method: "POST", url: "https://auth.acme.example/oauth/register", redirectUris: ["https://backend.composio.dev/api/v3/toolkits/auth/callback"] },
    answer: { status: 201, clientId: "(hidden)", message: null },
  });
  assert.ok(!("claims" in view[0]), "the view carries no claims");
  const refused = methodsView({ alternateMethods: list, registration: reg({ method: "Register by API", result: "refused", status: 400, message: "invalid_client_metadata" }) })[0];
  assert.deepEqual([refused.id, refused.result.status, refused.result.label, refused.result.createByCode?.answer], ["register-by-api", "blocked", "Blocked: refused (HTTP 400)", { status: 400, clientId: null, message: "invalid_client_metadata" }]);
});

test("a result saved before the agent named methods goes by host; an MCP-only one with no method becomes a method written from the provider's answer", () => {
  const list = methods(writer("MCP server", "npx acme-mcp"), writer("Open registration", "https://auth.acme.example/docs"));
  assert.deepEqual(createByCodeTarget(list, reg()), { id: "open-registration" });
  const r = reg({ endpoint: "https://mcp.acme.example/register", metadataUrl: "https://mcp.acme.example/.well-known/oauth-authorization-server", mcpOnly: true });
  assert.deepEqual(createByCodeTarget(list, r), { add: "MCP server" });
  const view = methodsView({ alternateMethods: list, registration: r });
  const made = view[0];
  assert.deepEqual(
    { id: made.id, name: made.name, where: made.where, listedBy: made.listedBy, status: made.result.status, label: made.result.label, by: made.result.by },
    { id: "mcp-server-2", name: "MCP server", where: "https://mcp.acme.example", listedBy: "code", status: "worked", label: "Worked: MCP server only", by: "code" },
  );
  assert.equal(made.description, "The provider's settings at https://mcp.acme.example/.well-known/oauth-authorization-server name a registration address for its MCP server: https://mcp.acme.example/register.");
  assert.deepEqual(made.extras, [{ label: "Registration address", type: "link", value: "https://mcp.acme.example/register" }, { label: "For the MCP server only", type: "yes_no", value: "yes" }]);
  assert.equal(view.length, 3);
  assert.equal(createByCodeTarget(list, reg({ endpoint: null, result: "not_offered" })), null);
});

test("code's facts come first, then the agent's own report; the list is ordered worked, blocked, not tried, neutral", () => {
  const list = methods(
    writer("Partner form", "https://partners.acme.example"),
    writer("Sandbox account", "https://sandbox.acme.example"),
    writer("Phone sign-up", "https://phone.acme.example"),
    writer("Listed but skipped", "https://skip.acme.example"),
    writer("Developer app", "https://dev.acme.example"),
    writer("Looked only", "https://look.acme.example"),
    writer("Slow one", "https://slow.acme.example"),
    writer("API key", "https://acme.example/keys"),
  );
  const s = signUp({
    appCreatedAt: "s3",
    wayStops: { "Phone sign-up": { reason: "phone", text: "The page asks for a phone number" } },
    notTried: [{ name: "Listed but skipped", reason: "the time ran out" }],
    timeUp: ["Slow one"],
    calls: [call("s1"), call("s2", "sandbox account"), call("s3", "Sandbox account"), call("s4", "Phone sign-up"), call("s5", "developer-app", "Account created"), call("s6", "Looked only"), call("s7", "Slow one"), call("s8", "API key")],
  });
  const reports: AgentMethodResult[] = [
    { name: "API key", status: "worked", reason: "A key was made on the keys page.", extras: [{ label: "Took", type: "duration", value: "2 minutes" }], proof: ["s8"] },
    { name: "Partner form", status: "blocked", reason: "It asks for a call with sales.", extras: [], proof: ["s99"] },
    { name: "Phone sign-up", status: "worked", reason: "It worked.", extras: [], proof: ["s4"] },
  ];
  const view = methodsView({ alternateMethods: list, walkthrough: { signUp: s, methodResults: reports } });
  assert.deepEqual(
    view.map((m) => [m.name, m.result.status, m.result.label, m.result.by]),
    [
      ["Sandbox account", "worked", "App registered", "agent"],
      ["Developer app", "worked", "Account created", "agent"],
      ["API key", "worked", "Worked", "agent"],
      ["Phone sign-up", "blocked", "Blocked: needs a phone number", "agent"],
      ["Partner form", "not_tried", "Not tried", null],
      ["Listed but skipped", "not_tried", "Not tried: the time ran out", null],
      ["Slow one", "not_tried", "Not finished: time ran out", "agent"],
      ["Looked only", "neutral", "Tried 1 action", "agent"],
    ],
  );
  const key = view.find((m) => m.name === "API key")!;
  assert.deepEqual([key.result.reason, key.result.found], ["A key was made on the keys page.", [{ label: "Took", type: "duration", value: "2 minutes" }]], "the agent's findings are kept apart from the docs' extras");
  assert.equal(view.find((m) => m.name === "Phone sign-up")!.result.reason, "It worked.", "code's stop wins, and the agent's reason stays visible beside it");
});

test("methods the agent found itself are listed, and the guide's own route never is", () => {
  const list = methods(writer("API key", "https://acme.example/keys"));
  const s = signUp({ calls: [{ ...call("s1", "Browser"), input: { url: "https://acme.example/docs" } }, call("s2"), { ...call("s3", "Device flow"), input: { url: "https://auth.acme.example/device" } }, call("s4", "Device flow", undefined, "register_app")] });
  const view = methodsView({ alternateMethods: list, walkthrough: { signUp: s, methodResults: [{ name: "main", status: "worked", reason: "", extras: [], proof: [] }] } });
  assert.deepEqual(view.map((m) => [m.name, m.listedBy, m.where, m.result.label]), [
    ["API key", "docs", "https://acme.example/keys", "Not tried"],
    ["Device flow", "agent", "https://auth.acme.example", "Tried 1 action"],
  ]);
});

test("the walkthrough agent is told about every method: the alternate methods, or the route list of older guides", () => {
  const list = methods(writer("Sandbox account", "https://sandbox.acme.example", { extras: [{ label: "Needs", type: "list", value: "an account\na phone" }] }), writer("Command line", "npx acme"));
  assert.deepEqual(methodHints({ alternateMethods: list as Guide["alternateMethods"], routes: undefined }), [
    { name: "Sandbox account", where: "https://sandbox.acme.example", description: "Sandbox account gives access.", extras: ["Needs: an account, a phone"] },
    { name: "Command line", where: "npx acme", description: "Command line gives access.", extras: [] },
  ]);
  const routes = [{ name: "Old way", gives: "api_key", where: "https://old.example", needs: ["account"], tryBy: "browser" as const, why: null, quote: "q", sourceUrl: "https://old.example", statedBy: "writer" }];
  assert.deepEqual(methodHints({ alternateMethods: undefined, routes }), [{ name: "Old way", where: "https://old.example", description: "", extras: ["Gives: api key", "Needs: account"] }]);
});

test("the writer's answer and the stored guide keep alternate methods through a round trip; older guides still load", () => {
  const answer = AgentGuideSchema.shape.alternateMethods.parse([{ name: "Token", description: "Free.[[1]]", where: "https://acme.example/t", claims: [] }]);
  assert.deepEqual(answer[0].extras, [], "extras default to none");
  assert.deepEqual(AgentGuideSchema.shape.alternateMethods.parse(undefined), [], "an answer without the list has none");

  const old = JSON.parse(readFileSync("lib/guide/fixtures/slack.json", "utf8"));
  const parsedOld = GuideSchema.parse(old);
  assert.equal(parsedOld.alternateMethods, undefined);
  const claim = { id: "c1", text: "Tokens are free", sourceUrl: null, quote: null, endpointUrl: null, check: null, evidence: { label: "unverified", reason: "no_source", checkedAt: "", excerpt: null, endpoint: null, note: null } };
  const stored = methodsFromWriter([{ ...writer("Token", "https://acme.example/t", { extras: [{ label: "Cost", type: "money", value: "Free" }] }), claims: [claim] }]);
  const { routes: _older, ...rest } = old;
  const withMethods = { ...rest, otherWays: null, alternateMethods: stored };
  const once = GuideSchema.parse(withMethods);
  const twice = GuideSchema.parse(JSON.parse(JSON.stringify(once)));
  assert.deepEqual(twice.alternateMethods, stored);
  assert.deepEqual(twice, once);
});

test("a method the agent reported on shows the agent's own reason, not code's note that it saw no action; long names stay whole", () => {
  const name = "Install app and get OAuth token";
  const list = methods(writer(name, "App settings page in your Miro Developer team"), writer("Timed out", "https://t.acme.example"));
  const s = signUp({ notTried: [{ name: name.slice(0, 30), reason: "the agent never reached it" }, { name: "Timed out", reason: "the time ran out" }] });
  const reports: AgentMethodResult[] = [{ name, status: "not_tried", reason: "It needs a Miro account, and sign-up was stopped by a CAPTCHA.", extras: [], proof: [] }];
  const view = methodsView({ alternateMethods: list, walkthrough: { signUp: s, methodResults: reports } });
  const install = view.find((m) => m.name === name)!;
  assert.deepEqual([install.result.label, install.result.by, install.result.reason], ["Not tried", "agent", "It needs a Miro account, and sign-up was stopped by a CAPTCHA."]);
  assert.equal(view.find((m) => m.name === "Timed out")!.result.label, "Not tried: the time ran out", "with no word from the agent, code's reason stays");
});
