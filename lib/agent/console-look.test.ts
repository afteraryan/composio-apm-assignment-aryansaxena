import assert from "node:assert/strict";
import { test } from "node:test";
import { ConsoleLookSchema } from "../guide/console-look";
import type { PageSigns } from "./browser";
import { judgeLook, lookAtConsole, plainText } from "./console-look";

const ARTICLE = "Words about the product and how to build with it. ".repeat(100);
const judge = (signs: Partial<PageSigns>, more: { url?: string; finalUrl?: string; status?: number | null } = {}) => {
  const url = more.url ?? "https://dev.acme.com/apps";
  return judgeLook(url, {
    finalUrl: more.finalUrl ?? url,
    status: more.status === undefined ? 200 : more.status,
    signs: { title: "Acme", text: "", headings: [], buttons: [], dialogs: [], passwordFields: 0, nameFields: 0, frames: [], ...signs },
  });
};

// Signs as read from the real pages on 11 December 2026.
test("the real sign-in pages are recognised", () => {
  const slack = judge({ text: "Your Apps You'll need to sign in to your Slack account to create an application. Don't see an app you're looking for?" });
  assert.equal(slack.result, "sign_in");
  assert.match(slack.pageText!, /You'll need to sign in to your Slack account to create an application\./);
  assert.equal(judge({ nameFields: 1, headings: ["Sign in"], text: "Sign in to continue to Google Cloud" }, { finalUrl: "https://accounts.google.com/v3/signin/identifier?x=1" }).result, "sign_in");
  assert.equal(judge({ nameFields: 1, headings: ["Log in or sign up for free"] }, { finalUrl: "https://www.dropbox.com/login" }).result, "sign_in");
  assert.equal(judge({ passwordFields: 1 }, { finalUrl: "https://moneybird.com/login" }).result, "sign_in");
  assert.equal(judge({ text: "Applications", dialogs: [{ text: "Welcome to the Developer Portal", buttons: ["Create Account", "Log In"] }] }).result, "sign_in");
});

test("a bot check is recognised, and is not taken for an error or a sign-in page", () => {
  const text = "Verify it's you Our systems have detected unusual traffic from your computer network. Press and hold button";
  const airtable = judge({ text, title: "Airtable" }, { status: 403, finalUrl: "https://airtable.com/login" });
  assert.equal(airtable.result, "bot_check");
  assert.match(airtable.pageText!, /unusual traffic from your computer network\./);
  assert.equal(judge({ title: "Just a moment..." }, { status: 403 }).result, "bot_check");
  assert.equal(judge({ frames: ["https://geo.captcha-delivery.com/captcha/"] }, { status: 403 }).result, "bot_check");
  // A challenge box beside a sign-in form is a sign-in page, and an article about bot checks is an article.
  assert.equal(judge({ passwordFields: 1, text: "Verify you are human", frames: ["https://challenges.cloudflare.com/x"] }).result, "sign_in");
  assert.equal(judge({ text: `${ARTICLE} Visitors see: verify you are human.`, headings: ["Set up a bot check"] }).result, "opened");
});

test("a public page is opened, and words about sign-in on it are never enough to say it asks for it", () => {
  assert.equal(judge({ text: ARTICLE, headings: ["Build with Acme"] }).result, "opened");
  assert.equal(judge({ text: ARTICLE, headings: ["Sign in with Slack"] }).result, "unclear");
  assert.equal(judge({ text: ARTICLE, buttons: ["Sign in"] }).result, "unclear");
  assert.equal(judge({ text: `${ARTICLE} You need to sign in to your account first.` }).result, "unclear");
  // An email field alone can be a newsletter form.
  assert.equal(judge({ text: ARTICLE, headings: ["Build with Acme"], nameFields: 1 }).result, "opened");
});

test("errors are failures, and pages that settle nothing are unclear", () => {
  assert.equal(judge({ text: "This is not the page you are looking for" }, { status: 404 }).result, "failed");
  assert.equal(judge({ text: ARTICLE }, { status: 500 }).result, "failed");
  assert.equal(judge({ text: "Sorry", headings: ["Page not found"] }).result, "failed");
  assert.equal(judge({ text: "Loading" }).result, "unclear");
  // Zoom sends its "create an app" address to the marketplace home page.
  const zoom = judge({ text: ARTICLE }, { url: "https://marketplace.zoom.us/develop/create", finalUrl: "https://marketplace.zoom.us/" });
  assert.equal(zoom.result, "unclear");
  assert.match(zoom.why, /home page instead of the address asked for/);
});

test("a look that cannot happen is recorded, sends nothing and never throws", async () => {
  const none = await lookAtConsole(null);
  assert.equal(ConsoleLookSchema.parse(none.look).result, "not_checked");
  const before = process.env.GUIDE_BROWSER;
  try {
    process.env.GUIDE_BROWSER = "off";
    assert.equal((await lookAtConsole("https://acme.com")).look.result, "not_checked");
    delete process.env.GUIDE_BROWSER;
    for (const url of ["http://127.0.0.1:3000/", "http://169.254.169.254/latest", "file:///etc/passwd", "nonsense"]) {
      const { look, image } = await lookAtConsole(url);
      assert.deepEqual([ConsoleLookSchema.parse(look).result, image], ["failed", null]);
      assert.match(look.why, /not a public web address/);
    }
  } finally {
    if (before === undefined) delete process.env.GUIDE_BROWSER;
    else process.env.GUIDE_BROWSER = before;
  }
});

test("page text is kept short and plain", () => {
  assert.equal(plainText("You’ll need <b>to</b>\n sign in"), "You'll need 'b'to'/b' sign in");
  assert.equal(plainText("  "), null);
  assert.equal(plainText("a".repeat(900))?.length, 200);
});

test("a block page is recognised only from its own words, never from a connection error (Goibibo, 13 December 2026)", () => {
  assert.equal(judge({ title: "Attention Required! | Cloudflare", text: "Sorry, you have been blocked You are unable to access example.com" }, { status: 403 }).result, "blocked");
  assert.equal(judge({ title: "Access Denied", text: "Access Denied You don't have permission to access \"http://www.example.com/\" on this server. Reference #18.6a2d3e17.1734000000.1f2e3d" }, { status: 403 }).result, "blocked");
  assert.equal(judge({ text: "Request unsuccessful. Incapsula incident ID: 123000-456" }).result, "blocked");
  assert.equal(judge({ text: "Sorry, this service is not available in your country." }).result, "blocked");
  // A browser connection error is not proof of a block: the site may simply be down.
  const chrome = judge({ title: "www.goibibo.com", text: "This site can't be reached The webpage at https://www.goibibo.com/ might be temporarily down or it may have moved permanently to a new web address. ERR_HTTP2_PROTOCOL_ERROR" });
  assert.notEqual(chrome.result, "blocked");
  // An article that mentions a country rule is an article.
  assert.equal(judge({ text: `${ARTICLE} Some plans are not available in your country.`, headings: ["Pricing"] }).result, "opened");
});
