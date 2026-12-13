// Run with: npm test
// Composio's answer for a provider, from saved excerpts of Composio's real pages (lib/agent/fixtures/composio). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { RunContext } from "./context";
import {
  checkComposio,
  composioAnswerText,
  matchToolkits,
  MAX_PAGE_READS,
  nameVariants,
  parseToolkitList,
  parseToolkitPage,
  TOOLKITS_LIST_URL,
  type Getter,
} from "./composio";
import { composioSupport } from "../guide/composio-support";
import { composioConnects } from "../guide/session-code";
import { ComposioAnswerSchema } from "../guide/schema";
import { deriveRunModel } from "../run-view/model";
import type { RunEvent } from "../guide/schema";

const DIR = "lib/agent/fixtures/composio";
const fixture = (f: string) => readFileSync(path.join(DIR, f), "utf8");
const LIST = fixture("toolkits-list.md");
const BASE = "https://docs.composio.dev/toolkits/";

/** Serves the saved pages like docs.composio.dev does: a toolkit page we have, else Composio's 404 page. */
function fakeGet(opts: { list?: "ok" | "error" | "down"; pages?: Record<string, string>; calls?: string[] } = {}): Getter {
  return async (url) => {
    opts.calls?.push(url);
    if (url === TOOLKITS_LIST_URL) {
      if (opts.list === "down") throw new Error("network down");
      return opts.list === "error" ? { status: 500, body: "Server error", finalUrl: url } : { status: 200, body: LIST, finalUrl: url };
    }
    const slug = url.slice(BASE.length).replace(/\.md$/, "");
    const body = opts.pages?.[slug] ?? (existsSync(path.join(DIR, `${slug}.md`)) ? fixture(`${slug}.md`) : null);
    return body ? { status: 200, body, finalUrl: url } : { status: 404, body: fixture("not-found.md"), finalUrl: url };
  };
}

const run = (slug: string, name: string, get: Getter = fakeGet()) => checkComposio(new RunContext(() => {}), slug, name, get);
/** The pipeline's ownCode rule, as lib/agent/run.ts writes it. */
const ownCode = (a: { managedOAuth: string; toolkitUrl: string | null }) => a.managedOAuth === "no" && !a.toolkitUrl;

// ---------------- reading Composio's pages ----------------

test("the list of toolkits is read row by row, with login types and the shared app column", () => {
  const rows = parseToolkitList(LIST)!;
  assert.ok(rows.length >= 20);
  assert.deepEqual(
    rows.find((r) => r.name === "Granola MCP"),
    { name: "Granola MCP", path: "granola_mcp", slug: "GRANOLA_MCP", auth: ["DCR_OAUTH"], managed: "no" },
  );
  assert.deepEqual(rows.find((r) => r.name === "Plausible Analytics")?.auth, ["API_KEY"]);
  assert.equal(rows.find((r) => r.name === "Plausible Analytics")?.managed, null);
  assert.deepEqual(rows.find((r) => r.name === "Jira")?.auth, ["OAUTH2", "S2S_OAUTH2", "API_KEY"]);
  // A name with a "|" in it does not break its row.
  assert.equal(rows.find((r) => r.slug === "WOLFRAM_ALPHA_API")?.name, "Wolfram|Alpha API");
});

test("a page that is not the list of toolkits is not read as an empty list", () => {
  assert.equal(parseToolkitList(fixture("not-found.md")), null);
  assert.equal(parseToolkitList("<html><body>Something went wrong</body></html>"), null);
});

test("a toolkit's own page gives its login type and whether Composio has a shared app", () => {
  const g = parseToolkitPage(fixture("granola_mcp.md"));
  assert.deepEqual(g.auth, ["DCR_OAUTH"]);
  assert.equal(g.managed, "no");
  assert.equal(g.slug, "GRANOLA_MCP");
  assert.equal(g.authLine, "**Auth:** DCR_OAUTH");
  assert.equal(parseToolkitPage(fixture("gmail.md")).managed, "yes");
  assert.equal(parseToolkitPage(fixture("plausible_analytics.md")).managed, null);
  assert.equal(parseToolkitPage(fixture("not-found.md")).auth, null);
});

// ---------------- matching ----------------

test("matching: the exact name or slug, names that start with the provider's name, and simple name variants", () => {
  const rows = parseToolkitList(LIST)!;
  const names = (slug: string, name: string) => matchToolkits(rows, slug, name).map((m) => `${m.row.name}${m.exact ? "" : " (starts with)"}`);
  assert.deepEqual(names("xero", "Xero"), ["Xero"]);
  // "X MCP"
  assert.deepEqual(names("granola", "Granola"), ["Granola MCP (starts with)"]);
  assert.deepEqual(names("mercury", "Mercury"), ["Mercury MCP (starts with)"]);
  assert.deepEqual(names("airtable", "Airtable"), ["Airtable", "Airtable MCP (starts with)"]);
  // By slug, ignoring case and punctuation.
  assert.deepEqual(names("hugging-face", "Hugging Face"), ["Hugging Face"]);
  assert.deepEqual(names("plausible-analytics", "Plausible Analytics"), ["Plausible Analytics"]);
  // Variants: a domain ending, a bracketed note, a trailing word such as HQ.
  assert.deepEqual(names("monday-com", "Monday.com"), ["Monday"]);
  assert.deepEqual(names("zulip", "Zulip (Zulip Cloud)"), ["Zulip"]);
  assert.deepEqual(names("zulip-hq", "Zulip HQ"), ["Zulip"]);
  assert.deepEqual(nameVariants("Monday.com"), ["Monday.com", "Monday"]);
  // A shorter name the list writes longer.
  assert.deepEqual(names("plausible", "Plausible"), ["Plausible Analytics (starts with)"]);
  // No match. Atlassian's Jira and Confluence do not carry its name, so the name match cannot find them.
  assert.deepEqual(names("fakturoid", "Fakturoid"), []);
  assert.deepEqual(names("atlassian", "Atlassian"), ["Atlassian MCP (starts with)"]);
  // A name that only begins with the same letters is not a match.
  assert.deepEqual(names("zoo", "Zoo"), []);
});

// ---------------- the answer, case by case ----------------

test("case 1: an OAuth toolkit with a shared app keeps today's wording", async () => {
  const c = await run("gmail", "Gmail");
  assert.equal(c.answer.support, "shared_app");
  assert.equal(c.answer.managedOAuth, "yes");
  assert.equal(c.answer.toolkitUrl, `${BASE}gmail`);
  assert.equal(
    c.answer.answer,
    "Composio has a shared Gmail app. With it, you skip every step in this guide. Your users will see Composio's name on the 'Allow' screen, and some Gmail rate limits are shared with other Composio customers. Use this guide when you want your own Gmail app.",
  );
  assert.equal(c.redirectUri, "https://backend.composio.dev/api/v1/auth-apps/add");
  assert.ok(c.toolkitText);
  assert.deepEqual(c.relatedToolkits, []);
  assert.equal(composioConnects(c.answer), true);
  assert.equal(ownCode(c.answer), false);
});

test("case 1 with other matches names them, and keeps the MCP toolkit in the related list", async () => {
  const c = await run("airtable", "Airtable");
  assert.equal(c.answer.support, "shared_app");
  assert.match(c.answer.answer, /^Composio has a shared Airtable app\. With it,/);
  assert.match(c.answer.answer, /Use this guide when you want your own Airtable app\. Composio also has: Airtable MCP\.$/);
  assert.deepEqual(c.relatedToolkits, [{ name: "Airtable MCP", url: `${BASE}airtable_mcp`, sharedApp: false, auth: ["DCR_OAUTH"] }]);
});

test("case 1 prefers the provider's own toolkit when two have a shared app, and names the other after it", async () => {
  const c = await run("zoom", "Zoom");
  assert.equal(c.answer.toolkit?.name, "Zoom");
  assert.match(c.answer.answer, /Composio also has: Zoom Phone\.$/);
  const d = await run("discord", "Discord");
  assert.equal(d.answer.toolkit?.name, "Discord");
  assert.match(d.answer.answer, /Composio also has: Discord Bot\.$/);
});

test("case 2: an OAuth toolkit without a shared app", async () => {
  const c = await run("xero", "Xero");
  assert.equal(c.answer.support, "own_app");
  assert.equal(c.answer.answer, "Composio connects Xero with your own OAuth app. This guide shows how to make one.");
  assert.equal(c.answer.managedOAuth, "no");
  assert.equal(c.answer.toolkitUrl, `${BASE}xero`);
  assert.equal(composioConnects(c.answer), true);
  assert.equal(ownCode(c.answer), false);
});

test("case 3: a toolkit that registers itself (DCR_OAUTH), with the claim saying what code read", async () => {
  const c = await run("granola", "Granola");
  assert.equal(c.answer.support, "self_registers");
  assert.equal(c.answer.answer, "Composio connects Granola through Granola MCP. It registers itself, so you do not need to make an app. That covers the tools of Granola MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.");
  assert.equal(c.answer.managedOAuth, "no");
  assert.equal(c.answer.toolkitUrl, null);
  assert.deepEqual(c.answer.toolkit, { name: "Granola MCP", slug: "GRANOLA_MCP", url: `${BASE}granola_mcp`, auth: ["DCR_OAUTH"], sharedApp: false });
  // No toolkit page for the agent: the guide is about an OAuth app Composio cannot use here.
  assert.equal(c.toolkitText, null);
  // Still in the related list, where lib/agent/registration.ts looks for a self-registering MCP toolkit.
  assert.deepEqual(c.relatedToolkits.map((t) => t.name), ["Granola MCP"]);
  assert.equal(composioConnects(c.answer), false);
  assert.equal(ownCode(c.answer), true);
  const claim = c.answer.claim;
  assert.equal(claim.evidence.label, "endpoint_checked");
  assert.equal(claim.sourceUrl, `${BASE}granola_mcp`);
  assert.match(claim.text, /has one toolkit for Granola: Granola MCP\./);
  assert.match(claim.text, /Code read the Granola MCP page \(https:\/\/docs\.composio\.dev\/toolkits\/granola_mcp\): Auth: DCR_OAUTH; Composio-managed OAuth available\? No\./);
  assert.equal(claim.evidence.endpoint?.bodyExcerpt, "**Auth:** DCR_OAUTH\n**Composio-managed OAuth available?** No");
  assert.equal(ComposioAnswerSchema.safeParse(c.answer).success, true);
});

test("case 3 for Atlassian and Mercury", async () => {
  assert.equal((await run("atlassian", "Atlassian")).answer.answer, "Composio connects Atlassian through Atlassian MCP. It registers itself, so you do not need to make an app. That covers the tools of Atlassian MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.");
  assert.equal((await run("mercury", "Mercury")).answer.answer, "Composio connects Mercury through Mercury MCP. It registers itself, so you do not need to make an app. That covers the tools of Mercury MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.");
});

test("case 4: an API key toolkit", async () => {
  const c = await run("plausible-analytics", "Plausible Analytics");
  assert.equal(c.answer.support, "api_key");
  assert.equal(c.answer.answer, "Composio connects Plausible Analytics with an API key, not OAuth. Each user gives their own key.");
  assert.equal(ownCode(c.answer), true);
  assert.match(c.answer.claim.text, /Auth: API_KEY; Composio-managed OAuth available\? N\/A/);
  // Named when its name is not the provider's.
  assert.equal((await run("plausible", "Plausible")).answer.answer, "Composio has no toolkit named Plausible. Its closest toolkit is Plausible Analytics. It uses an API key, not OAuth. Each user gives their own key.");
});

test("case 5: a toolkit with another login type, in plain words", async () => {
  const c = await run("zulip", "Zulip");
  assert.equal(c.answer.support, "other_login");
  assert.equal(c.answer.answer, "Composio connects Zulip through its Zulip toolkit, with a username and password.");
  assert.equal(ownCode(c.answer), true);
});

test("case 6: no toolkit at all", async () => {
  const c = await run("fakturoid", "Fakturoid");
  assert.equal(c.answer.support, "not_supported");
  assert.equal(c.answer.answer, "Composio has no toolkit for Fakturoid yet, so you cannot connect it through Composio.");
  assert.equal(ownCode(c.answer), true);
  assert.equal(c.answer.claim.evidence.label, "endpoint_checked");
  assert.match(c.answer.claim.text, /has no toolkit named Fakturoid and none whose name starts with Fakturoid\./);
  assert.equal(c.answer.claim.endpointUrl, TOOLKITS_LIST_URL);
});

test("case 7: the list could not be read and no toolkit page was found", async () => {
  for (const list of ["error", "down"] as const) {
    const c = await run("fakturoid", "Fakturoid", fakeGet({ list }));
    assert.equal(c.answer.support, "unknown");
    assert.equal(c.answer.managedOAuth, "unknown");
    assert.equal(c.answer.answer, "We could not check Composio's list during this run.");
    assert.equal(ownCode(c.answer), false);
  }
});

test("without the list, a toolkit page found by the provider's slug still answers", async () => {
  const c = await run("xero", "Xero", fakeGet({ list: "error" }));
  assert.equal(c.answer.support, "own_app");
  assert.equal(c.answer.toolkitUrl, `${BASE}xero`);
  assert.match(c.answer.claim.text, /^Composio's list of toolkits could not be read, but Composio has a page for Xero\./);
});

test("a toolkit's own page wins over the list", async () => {
  // The list says Xero has no shared app; a page that says Yes makes it case 1.
  const page = fixture("xero.md").replace("**Composio-managed OAuth available?** No", "**Composio-managed OAuth available?** Yes");
  const c = await run("xero", "Xero", fakeGet({ pages: { xero: page } }));
  assert.equal(c.answer.support, "shared_app");
});

test("when a toolkit page cannot be read, the list's values are used and the claim says so", async () => {
  const get: Getter = async (url) => (url.endsWith("granola_mcp") ? { status: 503, body: "", finalUrl: url } : fakeGet()(url));
  const c = await run("granola", "Granola", get);
  assert.equal(c.answer.support, "self_registers");
  assert.match(c.answer.claim.text, /The list gives Granola MCP the login type DCR_OAUTH and Managed App No\. Its own page could not be read\./);
  assert.equal(c.answer.claim.sourceUrl, TOOLKITS_LIST_URL);
});

test("several toolkits that only start with the provider's name: none is chosen, they are named, no page is read", async () => {
  const head = LIST.slice(0, LIST.indexOf("| [0CodeKit]"));
  const rows = Array.from({ length: 25 }, (_, i) => `| [Acme Part${i}](/toolkits/acme_part${i}.md) | \`ACME_PART${i}\` | 3 | 0 | OAUTH2 | Yes |`);
  const list = `${head}${rows.join("\n")}\n`;
  const calls: string[] = [];
  const base = fakeGet({ calls });
  const get: Getter = async (url) => (url === TOOLKITS_LIST_URL ? { status: 200, body: list, finalUrl: url } : base(url));
  const c = await run("acme", "Acme", get);
  assert.equal(calls.length, 0);
  assert.equal(c.answer.support, "not_supported");
  assert.equal(c.answer.toolkitUrl, null);
  assert.equal(
    c.answer.answer,
    "Composio has no toolkit for Acme itself. It has 25 toolkits whose names start with Acme: Acme Part0, Acme Part1, Acme Part2, Acme Part3, Acme Part4, and 20 more. Check the one for the product you need.",
  );
  assert.match(c.answer.claim.text, /has no toolkit named Acme, and 25 whose names start with Acme: Acme Part0, /);
});

test("the provider's own toolkit beats a product with a shared app; page reads are bounded", async () => {
  const head = LIST.slice(0, LIST.indexOf("| [0CodeKit]"));
  const rows = [
    "| [Acme](/toolkits/acme.md) | `ACME` | 3 | 0 | API_KEY | - |",
    "| [Acme MCP](/toolkits/acme_mcp.md) | `ACME_MCP` | 3 | 0 | DCR_OAUTH | No |",
    ...Array.from({ length: 6 }, (_, i) => `| [Acme Part${i}](/toolkits/acme_part${i}.md) | \`ACME_PART${i}\` | 3 | 0 | OAUTH2 | Yes |`),
    // Unrelated rows: a list under 20 rows is not read as Composio's list.
    ...Array.from({ length: 15 }, (_, i) => `| [Other${i}](/toolkits/other${i}.md) | \`OTHER${i}\` | 3 | 0 | OAUTH2 | Yes |`),
  ];
  const list = `${head}${rows.join("\n")}\n`;
  const calls: string[] = [];
  const base = fakeGet({ calls });
  const get: Getter = async (url) => (url === TOOLKITS_LIST_URL ? { status: 200, body: list, finalUrl: url } : base(url));
  const c = await run("acme", "Acme", get);
  assert.ok(calls.length <= MAX_PAGE_READS);
  assert.ok(calls.every((u) => !/acme_part/.test(u)));
  assert.equal(c.answer.support, "self_registers");
  assert.match(c.answer.answer, /^Composio connects Acme through Acme MCP\. .* Composio also has: Acme, Acme Part0, Acme Part1, Acme Part2, Acme Part3, and 2 more\.$/);
});

test("the wording of every case", () => {
  assert.equal(
    composioAnswerText("shared_app", "Meta", { name: "Meta Ads", auth: ["OAUTH2"], closest: true }),
    "Composio has no toolkit named Meta. Its closest toolkit is Meta Ads. It has a shared app, so if Meta Ads is what you need, you skip every step in this guide. Your users will see Composio's name on the 'Allow' screen, and some rate limits are shared with other Composio customers.",
  );
  const t = { name: "Acme MCP", auth: ["DCR_OAUTH"] };
  assert.equal(composioAnswerText("own_app", "Acme", { name: "Acme Books", auth: ["OAUTH2"] }), "Composio connects Acme through Acme Books with your own OAuth app. This guide shows how to make one.");
  assert.equal(composioAnswerText("self_registers", "Acme", t, ["Acme"]), "Composio connects Acme through Acme MCP. It registers itself, so you do not need to make an app. That covers the tools of Acme MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one. Composio also has: Acme.");
  assert.equal(composioAnswerText("other_login", "Acme", { name: "Acme MCP", auth: ["NO_AUTH"] }), "Composio connects Acme through Acme MCP, with no login.");
  assert.equal(composioAnswerText("other_login", "Acme", { name: "Acme", auth: ["BEARER_TOKEN", "BASIC"] }), "Composio connects Acme through its Acme toolkit, with a bearer token or a username and password.");
  assert.match(composioAnswerText("shared_app", "Acme", { name: "Acme Phone", auth: ["OAUTH2"] }), /^Composio has a shared Acme app in its Acme Phone toolkit\. With it,/);
});

// ---------------- the pages and older guides ----------------

test("composioSupport uses the saved kind, and works one out for guides written before it existed", () => {
  const old = (managedOAuth: "yes" | "no" | "unknown", toolkitUrl: string | null, relatedToolkits?: { name: string; url: string; sharedApp: boolean }[]) => ({ managedOAuth, toolkitUrl, relatedToolkits });
  assert.equal(composioSupport(old("yes", `${BASE}slack`)), "shared_app");
  assert.equal(composioSupport(old("no", `${BASE}xero`)), "own_app");
  assert.equal(composioSupport(old("no", null)), "not_supported");
  assert.equal(composioSupport(old("no", null, [{ name: "Acme MCP", url: `${BASE}acme_mcp`, sharedApp: false }])), "other_route");
  assert.equal(composioSupport(old("unknown", null)), "unknown");
  for (const support of ["self_registers", "api_key", "other_login"] as const) {
    assert.equal(composioSupport({ ...old("no", null), support }), support);
    assert.equal(composioConnects({ ...old("no", null), support }), false);
  }
});

test("every saved guide's Composio answer still parses", () => {
  for (const f of readdirSync("data/guides").filter((x) => x.endsWith(".json"))) {
    const g = JSON.parse(readFileSync(path.join("data/guides", f), "utf8"));
    const r = ComposioAnswerSchema.safeParse(g.composio);
    assert.ok(r.success, `${f}: ${r.success ? "" : r.error.message}`);
  }
});

test("the run page's Composio card names the route for the new kinds", () => {
  const ev = (seq: number, kind: RunEvent["kind"], message: string, data?: Record<string, unknown>): RunEvent =>
    ({ seq, at: new Date(Date.UTC(2026, 11, 13, 0, 0, seq)).toISOString(), elapsedMs: seq * 1000, kind, message, data });
  const card = (data: Record<string, unknown>, message: string) =>
    deriveRunModel([ev(0, "status", "Writing a guide for Granola", { providerName: "Granola", slug: "granola" }), ev(1, "early_answer", message, data)]).composio;
  const base = { providerName: "Granola", composioManagedOAuth: "no", composioToolkitUrl: null, developerConsoleUrl: null, consoleUrlChecked: false };
  const c = card(
    { ...base, composioSupport: "self_registers", composioToolkit: { name: "Granola MCP", url: `${BASE}granola_mcp`, auth: ["DCR_OAUTH"] } },
    "Composio connects Granola through Granola MCP. It registers itself, so you do not need to make an app. That covers the tools of Granola MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.",
  );
  assert.equal(c.state, "answered");
  if (c.state !== "answered") return;
  assert.equal(c.heading, "Composio connects Granola through Granola MCP, with no app to make");
  assert.equal(c.body, "It registers itself, so you do not need to make an app. That covers the tools of Granola MCP, through Composio's connection. Your own app is a separate route, shown in the steps when the provider offers one.");
  assert.deepEqual(c.links, [{ label: "Composio's Granola MCP page", href: `${BASE}granola_mcp` }]);
  const z = card({ ...base, providerName: "Zulip", composioSupport: "other_login", composioToolkit: { name: "Zulip", url: `${BASE}zulip`, auth: ["BASIC"] } }, "x");
  assert.equal(z.state === "answered" && z.heading, "Composio connects Granola with a username and password");
  // An older run without the kind keeps its old heading.
  const o = card(base, "Composio's list of OAuth apps has no Granola, so you cannot connect Granola through Composio yet.");
  assert.equal(o.state === "answered" && o.heading, "Composio cannot connect Granola yet");
});
