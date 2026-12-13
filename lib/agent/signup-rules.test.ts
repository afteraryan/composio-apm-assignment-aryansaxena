// Run with: npm test. The rules code enforces on the sign-up agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FETCH_TOOLS, PAID_BUTTON, STEPS_WAY, newClock, tickClock, timeShare, timeUpText, closedText, noWayStops, notTriedReason, pageOf, readEmail, recordStop, sameSite, sameWay, stopReason, stopRefusal, valueFor, wayOf, wayShown, waysNotTried, type Field, type Stop } from "./signup-rules";
import { PLAYERS } from "../guide/walkthrough";

const f = (o: Partial<Field>): Field => ({ n: 1, tag: "input", type: "text", label: "", autocomplete: "", name: "", ...o });

test("code stops at bot checks, CAPTCHAs, phone, card and file fields", () => {
  assert.equal(stopReason([], [], "", true)!.reason, "human_check");
  assert.equal(stopReason([], ["https://www.google.com/recaptcha/api2/anchor"], "", false)!.reason, "human_check");
  assert.equal(stopReason([], [], "Please confirm you're human to continue.", false)!.reason, "human_check");
  assert.equal(stopReason([f({ type: "tel" })], [], "", false)!.reason, "phone");
  assert.equal(stopReason([f({ label: "Mobile number" })], [], "", false)!.reason, "phone");
  assert.equal(stopReason([f({ autocomplete: "cc-number" })], [], "", false)!.reason, "card");
  assert.equal(stopReason([f({ type: "file" })], [], "", false)!.reason, "file_upload");
  assert.equal(stopReason([f({ label: "Work email" }), f({ tag: "a", label: "Call our phone line" })], [], "Create your account", false), null);
});

test("the agent types only what code allows", () => {
  const a = { email: "x@mail.example", password: "secret", codes: ["123456"] };
  assert.deepEqual(valueFor("email", undefined, a), { value: "x@mail.example" });
  assert.deepEqual(valueFor("password", "ignored", a), { value: "secret" });
  assert.deepEqual(valueFor("code_from_email", "123456", a), { value: "123456" });
  assert.ok("refused" in valueFor("code_from_email", "999999", a));
  assert.deepEqual(valueFor("short_answer", "Test", a), { value: "Test" });
  assert.ok("refused" in valueFor("short_answer", "someone@mail.example", a));
  assert.ok("refused" in valueFor("short_answer", "4111111111111111", a));
  assert.ok("refused" in valueFor("short_answer", "x".repeat(41), a));
});

test("buttons that spend money are refused", () => {
  assert.ok(PAID_BUTTON.test("Upgrade to Pro"));
  assert.ok(PAID_BUTTON.test("Buy now"));
  assert.ok(!PAID_BUTTON.test("Continue with free plan"));
});

test("links and codes are read from an email", () => {
  const r = readEmail("Your code is 482913. Or open https://app.example.com/verify?t=abc", '<a href="https://app.example.com/verify?t=abc&amp;x=1">Verify</a> <a href="https://example.com/unsubscribe">u</a>');
  assert.deepEqual(r.codes, ["482913"]);
  assert.ok(r.links.includes("https://app.example.com/verify?t=abc&x=1"));
  assert.ok(!r.links.some((l) => l.includes("unsubscribe")));
});

test("same site means the same last two parts of the host", () => {
  assert.ok(sameSite("https://app.notion.so/x", "https://www.notion.so/signup"));
  assert.ok(!sameSite("https://evil.example/notion.so", "https://www.notion.so/signup"));
});

test("links and codes from the throwaway inbox are hidden before anything is stored", async () => {
  const { hideInboxSecrets } = await import("./signup");
  const out = hideInboxSecrets("Open https://app.example.com/magic?t=abc or type 482913. Order 1482913 stays.", ["https://app.example.com/magic?t=abc"], ["482913"]);
  assert.equal(out, "Open [link from the email] or type [code from the email]. Order 1482913 stays.");
});

const CAPTCHA: Stop = { reason: "human_check", text: "a CAPTCHA is on the page" };
const PHONE: Stop = { reason: "phone", text: "the page asks for a phone number (\"Mobile\")" };

test("an action is on the way its route names, by the listed name, else its own short name, else the main way", () => {
  const listed = ["Developer portal", "Slack MCP server app rule"];
  assert.equal(wayOf(undefined, listed), PLAYERS.primary);
  assert.equal(wayOf("  ", listed), PLAYERS.primary);
  assert.equal(wayOf("developer  PORTAL", listed), "Developer portal");
  assert.equal(wayOf("Slack MCP server app rule", listed), "Slack MCP server app rule", "a listed name of 5 words still counts");
  assert.equal(wayOf("Sandbox account", listed), "Sandbox account");
  assert.equal(wayOf("a very long name for one way", listed), PLAYERS.primary);
  assert.ok(sameWay("Personal access token (PAT)", "Personal access token"));
  assert.equal(sameWay("API", "Personal API token"), false, "too short to match by part");
});

test("a page is told apart by its address without query, hash or last slash", () => {
  assert.equal(pageOf("https://miro.com/signup/?ref=x#top"), "https://miro.com/signup");
  assert.equal(pageOf("https://miro.com/signup"), pageOf("https://MIRO.com/signup/"));
  assert.notEqual(pageOf("https://miro.com/signup"), pageOf("https://developers.miro.com/"));
});

test("a stop closes only its own way, and the first stop on a way wins", () => {
  const w = noWayStops();
  assert.equal(recordStop(w, PLAYERS.primary, "https://miro.com/signup?x=1", CAPTCHA), true);
  assert.equal(recordStop(w, PLAYERS.primary, "https://miro.com/onboarding", PHONE), false, "the main way is already closed");
  assert.deepEqual(w.stops[PLAYERS.primary], CAPTCHA);
  assert.equal(recordStop(w, "Developer portal", "https://developers.miro.com/apps", PHONE), true, "another way closes on its own stop");
  assert.deepEqual(Object.keys(w.stops), [PLAYERS.primary, "Developer portal"]);
  assert.deepEqual([...w.blockedPages], ["https://miro.com/signup", "https://miro.com/onboarding", "https://developers.miro.com/apps"]);
  assert.match(closedText(wayShown("Developer portal", 2), PHONE, true), /Code closed method 2\. This method is finished\. Go on with the next method\.$/);
  assert.doesNotMatch(closedText(wayShown("Developer portal", 2), PHONE, true), /report/);
  assert.match(closedText(wayShown(PLAYERS.primary, null), CAPTCHA, false), /The way "primary" is closed\. Write your report\.$/);
});

test("after a stop, code refuses the closed way and any action on the blocked page, but allows looking and leaving", () => {
  const w = noWayStops();
  recordStop(w, PLAYERS.primary, "https://miro.com/signup", CAPTCHA);
  const on = (tool: string, way: string, target?: string, pageUrl = "https://miro.com/signup?step=2") => stopRefusal({ tool, way, shown: wayShown(way, way === PLAYERS.primary ? 1 : 2), pageUrl, target }, w, true);
  // Looking at the blocked page and moving between tabs: always allowed.
  for (const t of ["screenshot", "zoom", "read_page", "get_page_text", "wait", "check_inbox", "list_tabs", "switch_tab"]) assert.equal(on(t, PLAYERS.primary), null, t);
  // The closed way: nothing else, wherever the page is.
  assert.match(on("left_click", PLAYERS.primary, undefined, "https://miro.com/pricing")!, /^Refused: method 1 is closed \(a CAPTCHA is on the page\)\. Go on with the next method\.$/);
  assert.match(on("navigate", PLAYERS.primary, "https://developers.miro.com/")!, /closed/);
  // Another way on the blocked page: only leaving it.
  for (const t of ["left_click", "type", "key", "form_input", "scroll", "scroll_to"]) assert.match(on(t, "Developer portal")!, /^Refused: a person is needed on this page/, t);
  assert.equal(on("navigate", "Developer portal", "https://developers.miro.com/"), null);
  assert.equal(on("open_email_link", "Developer portal", "https://miro.com/verify?t=1"), null);
  assert.match(on("navigate", "Developer portal", "https://miro.com/signup#form")!, /^Refused: a person is needed on that page/, "going back to the blocked page");
  // Another way on another page: allowed.
  assert.equal(on("left_click", "Developer portal", undefined, "https://developers.miro.com/apps"), null);
  assert.match(stopRefusal({ tool: "left_click", way: PLAYERS.primary, pageUrl: "https://x.dev" }, w, false)!, /Write your report\.$/);
});

test("every listed way the agent never acted on is recorded as not tried, with a plain reason", () => {
  const calls = [{ method: "Developer portal" }, {}, { method: "Personal access token" }];
  assert.deepEqual(waysNotTried(["Developer portal", "Personal access token", "Sandbox OAuth app", "sandbox  oauth app"], calls, "the time ran out"), [{ name: "Sandbox OAuth app", reason: "the time ran out" }]);
  assert.deepEqual(waysNotTried([], calls, "x"), []);
  assert.equal(notTriedReason({ appCreated: true, timedOut: true, subtype: null }), "the app was registered another way");
  assert.equal(notTriedReason({ appCreated: false, timedOut: true, subtype: null }), "the time ran out");
  assert.equal(notTriedReason({ appCreated: false, timedOut: false, subtype: "error_max_budget_usd" }), "the spending limit ran out");
  assert.equal(notTriedReason({ appCreated: false, timedOut: false, subtype: "error_max_turns" }), "the agent used all its steps");
  assert.equal(notTriedReason({ appCreated: false, timedOut: false, subtype: null }), "the run ended early");
  assert.equal(notTriedReason({ appCreated: false, timedOut: false, subtype: "success" }), "our agent's report does not mention it");
});

test("the one walkthrough agent's words for its first two methods map to code's names", () => {
  assert.equal(wayOf("steps", ["API key"]), STEPS_WAY);
  assert.equal(wayOf("main", ["API key"]), PLAYERS.primary);
  assert.equal(wayOf("Main method", ["API key"]), PLAYERS.primary);
  assert.equal(wayOf("api key", ["API key"]), "API key");
  assert.equal(wayOf("Device flow", ["API key"]), "Device flow");
});

test("code's registration request is refused on a closed method, never on a blocked page; reading a page leaves the page, as navigate does", () => {
  const w = noWayStops();
  recordStop(w, "API key", "https://acme.example/keys", { reason: "phone", text: "a phone number" });
  for (const tool of FETCH_TOOLS) {
    assert.match(stopRefusal({ tool, way: "API key", pageUrl: "https://acme.example/other" }, w, true) ?? "", /closed/);
    assert.equal(stopRefusal({ tool, way: PLAYERS.primary, pageUrl: "https://acme.example/keys" }, w, true), null);
  }
  assert.match(stopRefusal({ tool: "left_click", way: PLAYERS.primary, pageUrl: "https://acme.example/keys" }, w, true) ?? "", /person is needed on this page/);
  for (const tool of ["read_doc", "open_address"]) {
    assert.equal(stopRefusal({ tool, way: PLAYERS.primary, pageUrl: "https://acme.example/keys", target: "https://acme.example/docs" }, w, true), null);
    assert.match(stopRefusal({ tool, way: PLAYERS.primary, pageUrl: "https://acme.example/docs", target: "https://acme.example/keys" }, w, true) ?? "", /person is needed on that page/);
  }
});

test("each method gets a fair share of the time left when it starts: the main method three, the others one", () => {
  assert.equal(timeShare(STEPS_WAY, 600_000, [STEPS_WAY, PLAYERS.primary, "A", "B"]), 100_000);
  assert.equal(timeShare(PLAYERS.primary, 500_000, [PLAYERS.primary, "A", "B"]), 300_000);
  assert.equal(timeShare("B", 50_000, ["B"]), 50_000, "the last method gets all that is left");
  assert.equal(timeShare("A", -5, ["A"]), 0);
});

test("the clock gives a method its share when it starts, counts its time, and closes it once when its time is up", () => {
  const c = newClock([STEPS_WAY, PLAYERS.primary, "A"], 0);
  const deadline = 500_000;
  assert.deepEqual(tickClock(c, STEPS_WAY, 0, deadline), { started: 100_000, upNow: false });
  assert.deepEqual(tickClock(c, STEPS_WAY, 60_000, deadline), { started: null, upNow: false });
  // The step check ended early: the time it did not use goes to the methods after it.
  assert.deepEqual(tickClock(c, PLAYERS.primary, 80_000, deadline), { started: 315_000, upNow: false });
  assert.deepEqual(tickClock(c, PLAYERS.primary, 400_000, deadline), { started: null, upNow: true });
  assert.deepEqual(tickClock(c, PLAYERS.primary, 410_000, deadline), { started: null, upNow: false }, "closed once");
  assert.deepEqual(c.timeUp, [PLAYERS.primary]);
  assert.deepEqual(tickClock(c, "Found way", 420_000, deadline), { started: 40_000, upNow: false }, "a method the agent found joins the plan with the last of the time");
  assert.ok(c.plan.includes("Found way"));
  assert.match(timeUpText("A"), /^TIME UP: .*"A".*next method/);
});

test("a listed way keeps its whole name, also past 30 characters", () => {
  const listed = ["Install app and get OAuth token"];
  assert.equal(wayOf("install app and get oauth token", listed), "Install app and get OAuth token");
  assert.deepEqual(waysNotTried(listed, [], "the time ran out"), [{ name: "Install app and get OAuth token", reason: "the time ran out" }]);
  assert.equal(notTriedReason({ appCreated: false, timedOut: false, subtype: "success" }), "our agent's report does not mention it");
});
