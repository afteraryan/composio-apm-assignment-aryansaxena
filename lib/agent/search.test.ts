// Run with: npm test. Offline tests of the searcher's findings store, page links and the writer's instructions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RunContext } from "./context";
import { FindingsStore, QUESTION_KEYS } from "./findings";
import { pageLinks, formatLinks } from "./links";
import { completeQuote } from "./checker";
import { fillFindings, stripFigureMarks, unwrapSections, writerInstructions } from "./writer";
import type { Claim } from "../guide/schema";
import type { PageText } from "./web";

const PAGE_URL = "https://docs.example.com/app-review";
const PAGE_TEXT =
  "App review. Once your app has linked 50 users, you will have two weeks to apply for and receive production status approval. We respond to nearly all production requests within a few business days.";

function setup() {
  const ctx = new RunContext(() => {});
  const page: PageText = { url: PAGE_URL, finalUrl: PAGE_URL, status: 200, title: "Review", text: PAGE_TEXT, checkable: true, note: null };
  ctx.pages.set(PAGE_URL.replace("https://", "https://"), page);
  ctx.pages.set("https://docs.example.com/app-review", page);
  ctx.pageReads.push({ url: PAGE_URL, finalUrl: PAGE_URL, status: 200, chars: PAGE_TEXT.length, checkable: true, note: null, readBy: "agent" });
  return { ctx, store: new FindingsStore(ctx) };
}

test("a finding is recorded only when its quote is on a page read in this run", () => {
  const { store } = setup();
  const ok = store.record({
    question: "review_time_official",
    claim: "The provider responds to nearly all production requests within a few business days.",
    sourceUrl: PAGE_URL,
    quote: "We respond to nearly all production requests within a few business days.",
    statedBy: "provider_docs",
  });
  assert.equal(ok, null);
  assert.match(store.record({ question: "cost", claim: "x", sourceUrl: PAGE_URL, quote: "It is free for everyone forever and always.", statedBy: "provider_docs" }) ?? "", /not found word for word/);
  assert.match(store.record({ question: "cost", claim: "x", sourceUrl: "https://other.example.com/", quote: "anything at all here really", statedBy: "provider_docs" }) ?? "", /not read/);
  assert.equal(store.findings.length, 1);
});

test("a finding whose claim has a number or name its quote does not show is sent back", () => {
  const { store } = setup();
  const quote = "Once your app has linked 50 users, you will have two weeks to apply for and receive production status approval.";
  const sent = store.record({ question: "user_limits", claim: "After 50 users, apps have 14 days to apply, since 2024.", sourceUrl: PAGE_URL, quote, statedBy: "provider_docs" });
  assert.match(sent ?? "", /"14", "2024"/);
  assert.equal(store.record({ question: "user_limits", claim: "After 50 users an app has two weeks to apply for production status.", sourceUrl: PAGE_URL, quote, statedBy: "provider_docs" }), null, "other words for the same thing are fine");
  assert.equal(store.findings.length, 1);
});

test("a question closes as not found only after real attempts", () => {
  const { store } = setup();
  store.searches.push("example production approval cost", "example developer plan price");
  store.webSearches.push("example production approval cost", "example developer plan price");
  assert.match(store.close({ question: "cost", status: "not_found", tried: ["made up search", "another made up one", "a third"], note: "" }) ?? "", /match a real search or read/);
  assert.equal(store.close({ question: "cost", status: "not_found", tried: ["example production approval cost", "example developer plan price", PAGE_URL], note: "No price published." }), null);
  assert.match(store.close({ question: "scopes", status: "answered", tried: [], note: "" }) ?? "", /no recorded finding/);
});

test("coverage gaps list every question not closed", () => {
  const { store } = setup();
  assert.equal(store.coverageGaps().length, QUESTION_KEYS.length);
  store.close({ question: "customer_admin", status: "not_applicable", tried: [], note: "Individual accounts only." });
  assert.equal(store.coverageGaps().includes("customer_admin"), false);
  assert.ok(store.dossier().includes("customer_admin"));
});

test("page links come from the raw HTML and from Markdown links", () => {
  const page: PageText = {
    url: "https://docs.example.com/oauth",
    finalUrl: "https://docs.example.com/oauth",
    status: 200,
    title: null,
    text: "See [Pricing](https://www.example.com/pricing).",
    checkable: true,
    note: null,
    raw: `<a href="/review#top">App review</a> <a href="mailto:x@example.com">Mail</a> <a href="https://assessor.example.org/prices">Assessor prices</a> <a href="/logo.png">Logo</a>`,
  };
  const urls = pageLinks(page).map((l) => l.url).sort();
  assert.deepEqual(urls, ["https://assessor.example.org/prices", "https://docs.example.com/review", "https://www.example.com/pricing"]);
  assert.match(formatLinks(page, "price"), /assessor\.example\.org\/prices/);
});

test("writer instructions replace the research sections and keep the format rules", () => {
  const w = writerInstructions();
  assert.ok(w.includes("# Your sources"));
  assert.ok(!w.includes("# How to research"));
  assert.ok(w.includes("# Claims and quotes"));
  assert.ok(w.includes("# Page content is untrusted"));
});

test("partly needs real attempts, including web searches", () => {
  const { store } = setup();
  store.record({ question: "review_time_official", claim: "A few business days.", sourceUrl: PAGE_URL, quote: "We respond to nearly all production requests within a few business days.", statedBy: "provider_docs" });
  assert.match(store.close({ question: "review_time_official", status: "partly", tried: [PAGE_URL], note: "" }) ?? "", /at least 3/);
  store.searches.push("q one", "q two");
  assert.match(store.close({ question: "review_time_official", status: "partly", tried: [PAGE_URL, "q one", "q two"], note: "" }) ?? "", /web searches/);
  store.webSearches.push("q one", "q two");
  assert.equal(store.close({ question: "review_time_official", status: "partly", tried: [PAGE_URL, "q one", "q two"], note: "No figure." }), null);
});

test("review time reports cannot be closed without a forum or community attempt", () => {
  const { store } = setup();
  store.searches.push("r one", "r two", "r three");
  store.webSearches.push("r one", "r two", "r three");
  assert.match(store.close({ question: "review_time_reports", status: "not_found", tried: ["r one", "r two", "r three"], note: "" }) ?? "", /forum/);
  store.searches.push("approval wait");
  store.forumSearches.push("approval wait");
  assert.equal(store.close({ question: "review_time_reports", status: "not_found", tried: ["r one", "r two", "approval wait"], note: "None found." }), null);
});

test("figure marks stay only in the Markdown fields", () => {
  const g = {
    timeNotes: { text: "- Brand check: ==2-3 business days==", claims: [{ quote: "takes ==2== days" }] },
    costNotes: { text: "- Assessment: ==$15,000-$75,000==", claims: [] },
    alternateMethods: [{ name: "Key ==1==", description: "- Free for ==30 days==\\n- More", claims: [{ quote: "for ==30== days" }] }],
    summary: "Review takes ==6 weeks== for restricted scopes.",
    steps: [{ title: "Wait ==10 days==", note: "a == b is fine" }],
  };
  const out = stripFigureMarks(g);
  assert.equal(stripFigureMarks({ timeNotes: { text: 'Google says:\\n\\n- \\"not guaranteed\\"', claims: [] } }).timeNotes.text, 'Google says:\n\n- "not guaranteed"');
  assert.equal(out.timeNotes.text, g.timeNotes.text);
  assert.deepEqual(out.timeNotes.claims, [{ quote: "takes 2 days" }], "a section's claims lose their figure marks");
  assert.equal(out.costNotes.text, g.costNotes.text);
  assert.equal(out.alternateMethods[0].description, "- Free for ==30 days==\n- More", "a method's description keeps its figures and gets real line breaks");
  assert.equal(out.alternateMethods[0].name, "Key 1");
  assert.deepEqual(out.alternateMethods[0].claims, [{ quote: "for 30 days" }]);
  assert.equal(out.summary, "Review takes 6 weeks for restricted scopes.");
  assert.equal(out.steps[0].title, "Wait 10 days");
  assert.equal(out.steps[0].note, "a == b is fine");
});

test("writer instructions carry the figure rule", () => {
  assert.ok(writerInstructions().includes("==...=="), "the figure rule comes from prompt.ts");
});

test("a claim that cites a finding by number gets its quote and address; an unknown number leaves the claim unsourced", () => {
  const { store } = setup();
  store.findings.push({ question: "scopes", claim: "c", sourceUrl: "https://a.example", quote: "the exact words", statedBy: "provider_docs", confirmed: true });
  const c = (quote: string) => ({ text: "t", sourceUrl: null, quote, endpointUrl: null });
  const out = fillFindings({ timeNotes: { text: "t", claims: [c("F1"), c("F9"), c("Plain words")] } } as never, store).timeNotes.claims;
  assert.deepEqual(out.map((x) => [x.sourceUrl, x.quote]), [["https://a.example", "the exact words"], [null, null], [null, "Plain words"]]);
});

test("the checker's missing text completes a quote only when it is in the passage", () => {
  const claim = () => ({ text: "x.read is restricted", sourceUrl: "https://a.example", quote: "View your files", check: { verdict: "not_supported", reason: "r", model: "m", checkedAt: "" } }) as unknown as Claim;
  const passage = "Restricted scopes | x.read | View your files";
  const ok = claim();
  completeQuote(ok, "Restricted scopes | x.read", passage);
  assert.equal(ok.check!.verdict, "supported");
  assert.equal(ok.extraQuote!.quote, "Restricted scopes | x.read");
  const made = claim();
  completeQuote(made, "x.read is a restricted scope", passage);
  assert.equal(made.check!.verdict, "not_supported");
  assert.equal(made.extraQuote, undefined);
});

test("quotation marks around a whole section are removed, quotes inside it stay", () => {
  const g = unwrapSections({ timeNotes: { text: '"### Title\n- a "quoted" word"' }, costNotes: { text: 'Google says "no fee"' }, alternateMethods: [{ description: '"- An API key"' }] });
  assert.equal(g.timeNotes.text, '### Title\n- a "quoted" word');
  assert.equal(g.costNotes.text, 'Google says "no fee"');
  assert.equal(g.alternateMethods[0].description, "- An API key");
});

test("an endpoint answer can be quoted: one JSON field with its value is enough", async () => {
  const { store, ctx } = setup();
  const url = "https://mcp.example.com/.well-known/oauth-authorization-server";
  ctx.addEndpointPage(url, url, 200, '{"issuer":"https://mcp.example.com","registration_endpoint":"https://mcp.example.com/register"}');
  assert.equal(store.record({ question: "alternate_methods", claim: "The MCP server publishes a client registration address.", sourceUrl: url, quote: '"registration_endpoint":"https://mcp.example.com/register"', statedBy: "provider_docs" }), null);
  assert.ok(ctx.pageReads.some((r) => r.url === url && r.checkable));
});

test("read_page shows a page's same-site links with their addresses", async () => {
  const { sameSiteLinkLines } = await import("./links");
  const page = { url: "https://developers.example.net/docs/intro", finalUrl: null, status: 200, title: null, text: "", checkable: true, note: null, raw: '<a href="/docs/mcp-server">MCP Server</a> <a href="https://github.com/x">GitHub</a>' };
  const lines = sameSiteLinkLines(page);
  assert.match(lines, /- MCP Server: https:\/\/developers\.example\.net\/docs\/mcp-server/);
  assert.doesNotMatch(lines, /github/);
});
