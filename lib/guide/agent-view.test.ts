import assert from "node:assert/strict";
import { test } from "node:test";
import { agentView } from "./agent-view";
import { readFixtureGuide as readGuide } from "./fixtures/load";

const view = async (slug: string) => agentView((await readGuide(slug))!, `https://example.test/guides/${slug}`);

test("alternate methods sit in the same three groups as the console app, once each, with code's result and no highlight marks", async () => {
  const g = (await readGuide("calendly"))!;
  const m = (id: string, name: string, where: string) => ({ id, name, description: `About ${name}, up to ==100== calls.`, where, extras: [], claims: [] });
  // A new-style result: the agent named the method it asked for (older results are matched by address).
  const registration = { ...g.registration!, method: "Calendly MCP server" };
  const v = agentView({ ...g, registration, alternateMethods: [m("mcp", "Calendly MCP server", "https://mcp.calendly.com"), m("pat", "Personal access token", "https://calendly.com/integrations/api_webhooks")] } as typeof g, "");
  const part = (from: string, to: string) => v.slice(v.indexOf(from), v.indexOf(to));
  const worked = part("### Ways our agents finished on their own", "### Ways where our agents were stopped");
  const other = part("### Ways our agents did not try or could not finish", "## What our agent saw");
  assert.match(worked, /\*\*Calendly MCP server\*\*: Worked: MCP server only\. \(checked by our code\)/);
  assert.match(worked, /Still needs you: signing in and clicking Allow/);
  assert.match(other, /\*\*Personal access token\*\*: Not tried/);
  assert.equal(v.match(/Calendly MCP server\*\*/g)?.length, 1);
  assert.doesNotMatch(v, /### Alternate methods|==100==/);
  assert.match(v, /up to 100 calls/);
});

test("Calendly: sign-up and the browser are findings under one way, the developer's own console app", async () => {
  const v = await view("calendly");
  const blocked = v.slice(v.indexOf("### Ways where our agents were stopped"), v.indexOf("## What our agent saw"));
  assert.match(blocked, /\*\*Your own app, made in Calendly's developer console\*\*/);
  assert.match(blocked, /Getting an account: our agent filled in the sign-up form, and was stopped by a human check/);
  assert.match(blocked, /Making the app: with no account, our agent was stopped at step 2, "Create a Sandbox OAuth app"/);
  // Our test methods are not offered as ways of their own.
  assert.doesNotMatch(v, /\*\*Sign up\*\*|\*\*Browser\*\*/);
});

test("lines only our agent saw are labelled, and only screenshot-backed ones are kept", async () => {
  const v = await view("calendly");
  const seen = v.slice(v.indexOf("## What our agent saw"), v.indexOf("## Links and permissions"));
  for (const line of seen.split("\n").filter((l) => l.startsWith("- "))) assert.match(line, /\(seen by our agent, not checked by a person\)$/);
  assert.match(seen, /Step 1: .*developer\.calendly\.com opens public docs/);
});

test("a guide no agent tried says so, and has no tried-ways sections made up", async () => {
  const g = (await readGuide("calendly"))!;
  const v = agentView({ ...g, walkthrough: undefined, registration: undefined }, "https://example.test/guides/calendly");
  assert.match(v, /Our agents have not tried this guide yet/);
  assert.doesNotMatch(v, /## What our agent saw/);
});

test("no screenshots, videos or proof numbers in the agent view", async () => {
  const v = await view("calendly");
  assert.doesNotMatch(v, /\.jpg|\.png|\.webm|\.mp4|\[\[\d+\]\]|!\[/);
});

const CONTACT = {
  kind: "Q and A forum" as const,
  name: "Calendly Developer Community",
  url: "https://community.calendly.com",
  useFor: "Questions about the API and OAuth apps.",
  claim: {
    id: "c900",
    text: "Calendly's developer community answers API questions.",
    sourceUrl: "https://developer.calendly.com/support",
    quote: "Ask questions in the Calendly Developer Community",
    endpointUrl: null,
    evidence: { label: "quote_confirmed" as const, reason: "quote_found" as const, checkedAt: "2026-12-12T00:00:00.000Z", excerpt: null, endpoint: null, note: null },
    check: null,
  },
};

test("who to contact: the provider's contacts with what to bring and their source, then Composio's", async () => {
  const g = (await readGuide("calendly"))!;
  const v = agentView({ ...g, contacts: [CONTACT] }, "https://example.test/guides/calendly");
  const part = v.slice(v.indexOf("## Who to contact when you are stuck"), v.indexOf("## What this guide could not confirm"));
  assert.match(part, /- Q and A forum: Calendly Developer Community, https:\/\/community\.calendly\.com\. Bring here: Questions about the API and OAuth apps\. \(the sources say: https:\/\/developer\.calendly\.com\/support\)/);
  assert.ok(part.indexOf("Calendly Developer Community") < part.indexOf("support@composio.dev"));
  assert.match(part, /Docs: Composio's Calendly page, https:\/\/docs\.composio\.dev\/toolkits\/calendly/);
});

test("who to contact: an old guide says contacts were not collected, an empty list says none was found", async () => {
  const g = (await readGuide("calendly"))!;
  assert.match(agentView({ ...g, contacts: undefined }, ""), /this guide was made before contacts were collected/);
  assert.match(agentView({ ...g, contacts: [] }, ""), /Calendly: no developer contact was found/);
});

test("when our agent signed up and registered an app, the console way worked with no person, and the no-account stop is left out", async () => {
  const g = (await readGuide("calendly"))!;
  const w = g.walkthrough!;
  const v = agentView({ ...g, walkthrough: { ...w, signUp: { ...w.signUp!, outcome: "app_created", stop: null } } }, "");
  const worked = v.slice(v.indexOf("### Ways our agents finished on their own"), v.indexOf("### Ways where our agents were stopped"));
  const needs = v.slice(v.indexOf("### Ways where our agents were stopped"), v.indexOf("## What our agent saw"));
  assert.match(worked, /Your own app, made in Calendly's developer console/);
  assert.match(worked, /created one and registered an app with a test email address/);
  assert.doesNotMatch(v, /Making the app: with no account/);
  assert.match(needs, /- None: our agents were not stopped on any way they tried\./);
});

test("sign-up results: a person needed or a site block uses the agent's own tag, labelled as its words; a broken try says it was not tried", async () => {
  const g = (await readGuide("calendly"))!;
  const w = g.walkthrough!;
  const withSignUp = (o: Record<string, unknown>) => agentView({ ...g, walkthrough: { ...w, signUp: { ...w.signUp!, stop: null, ...o } } } as typeof g, "");
  assert.match(withSignUp({ outcome: "needs_person", label: "Human check after the form" }), /Getting an account: our agent was stopped where a person is needed: Human check after the form \(seen by our agent, not checked by a person\)/);
  assert.match(withSignUp({ outcome: "blocked", label: "Access denied" }), /Getting an account: the site stopped our agent: Access denied \(seen by our agent/);
  assert.match(withSignUp({ outcome: "blocked", label: null }), /Getting an account: the site stopped our agent\. \(checked by our code\)/);
  const broken = withSignUp({ outcome: "failed", failure: "Error: You've hit your 5-hour limit" });
  assert.match(broken, /Getting an account: our test did not finish, so this was not tried\./);
  assert.doesNotMatch(broken, /did not get an account/);
});

test("an account our agent made, then a block: both are said, and the console way stays under stopped", async () => {
  const g = (await readGuide("calendly"))!;
  const w = g.walkthrough!;
  const v = agentView({ ...g, walkthrough: { ...w, signUp: { ...w.signUp!, outcome: "needs_person", stop: { reason: "phone", text: "a phone number is asked" }, calls: [{ ...w.calls[0], key: "Account created" }] } } } as typeof g, "");
  const stopped = v.slice(v.indexOf("### Ways where our agents were stopped"), v.indexOf("## What our agent saw"));
  assert.match(stopped, /Getting an account: our agent created one with a test email address/);
  assert.match(stopped, /After that, our agent was stopped by a phone number \("a phone number is asked"\)/);
  assert.match(agentView({ ...g, walkthrough: { ...w, signUp: { ...w.signUp!, outcome: "needs_person", stop: { reason: "card", text: "card form" }, calls: [] } } } as typeof g, ""), /Getting an account: our agent filled in the sign-up form, and was stopped by card or billing details \("card form"\)/);
});

test("Skyscanner, no OAuth: no console app, no client secret, no Allow screen, no false 'tried' line; its other ways and steps stay", async () => {
  const v = await view("skyscanner");
  assert.match(v, /^# Skyscanner: no OAuth app to register\. Guide for coding agents/);
  assert.doesNotMatch(v, /OAuth setup guide/);
  assert.doesNotMatch(v, /Your own app, made in/);
  assert.doesNotMatch(v, /client secret/);
  assert.doesNotMatch(v, /click Allow|clicking Allow/);
  assert.doesNotMatch(v, /not stopped on any way they tried/);
  assert.doesNotMatch(v, /OAuth docs:/);
  assert.match(v, /Our agents have not tried this guide yet\./);
  assert.match(v, /- Developer docs: https:\/\/developers\.skyscanner\.net\/docs\/intro/);
  assert.match(v, /\*\*Partner API key\*\*/);
  assert.match(v, /\*\*Partner MCP server\*\*/);
  assert.match(v, /### Step 5: Use your API key in your backend/);
});

test("Calendly, an OAuth guide, keeps its console app, its client secret and its Allow screen", async () => {
  const v = await view("calendly");
  assert.match(v, /^# Calendly: OAuth setup guide for coding agents/);
  assert.match(v, /\*\*Your own app, made in Calendly's developer console\*\*/);
  assert.match(v, /copying the client secret, and clicking Allow/);
  assert.match(v, /Every way still needs you at some points, at least to sign in to your own account and click Allow/);
  assert.doesNotMatch(v, /Our agents have not tried this guide yet/);
});

test("Skyscanner, which Composio cannot connect: no Composio contacts, no blockers or open questions, nothing calculated", async () => {
  const v = await view("skyscanner");
  assert.doesNotMatch(v, /Composio, for problems with a Composio auth config/);
  assert.doesNotMatch(v, /## Problems people hit|## What this guide could not confirm/);
  assert.match(v, /- Difficulty, hands-on time and waiting time: not calculated, because there is no OAuth method\./);
  assert.match(v, /Skyscanner Partner Support/);
});
