/**
 * A headless browser for pages that only show their text after JavaScript runs, and for sites that
 * turn away plain requests. Uses the Chrome or Edge already installed on the machine (playwright-core,
 * no browser download).
 *
 * Safety: the same rules as the plain reader. Every request the page makes, including scripts, must go
 * to a public http or https address (checked with assertPublicUrl), or it is blocked. A redirect cannot be
 * blocked this way, so when one led to an address that is not public, nothing from the page is kept. Images, media and fonts are not loaded (lookAtPage loads images and fonts, for its screenshot).
 * No cookies or logins are kept between pages:
 * each page gets a fresh context. Page content is untrusted data; nothing on the page can call our tools.
 *
 * Mode, from the environment variable GUIDE_BROWSER:
 *   fallback (default)  use the browser only when the cheaper ways of reading a page found no text
 *   always              render every ordinary page in the browser (slower; used for comparison)
 *   off                 never use the browser
 */
import fs from "node:fs";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { BLUR_SCRIPT } from "./private-blur";
import { assertPublicUrl } from "./web";

export type BrowserMode = "fallback" | "always" | "off";

export function browserMode(): BrowserMode {
  const m = (process.env.GUIDE_BROWSER ?? "fallback").toLowerCase();
  return m === "off" || m === "always" ? m : "fallback";
}

const NAV_TIMEOUT_MS = 25_000;
const SETTLE_MS = 4_000;
const CHALLENGE_WAIT_MS = 10_000;
const IDLE_CLOSE_MS = 45_000;
const MAX_HTML = 4_000_000;

const CANDIDATES = [
  process.env.GUIDE_BROWSER_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function executablePath(): string | null {
  for (const p of CANDIDATES) if (p && fs.existsSync(p)) return p;
  return null;
}

/**
 * Extra launch flags from GUIDE_BROWSER_ARGS, separated by spaces. Unset locally, so local runs are unchanged.
 * The container sets "--no-sandbox --disable-dev-shm-usage" because Chromium's sandbox needs kernel
 * features that containers normally do not give. Trade-off: without the sandbox, a browser exploit in an
 * untrusted page would not be contained by Chromium. The mitigations are that every request must go to a
 * public address (see hostIsPublic), nothing is kept between pages, and the container runs as a non-root user.
 */
export function extraBrowserArgs(value: string | undefined = process.env.GUIDE_BROWSER_ARGS): string[] {
  return (value ?? "").split(/\s+/).filter((a) => a.startsWith("--"));
}

/**
 * The settings the browser process is started with. Without this, Playwright hands the browser a copy of every
 * environment variable of the server, the API key and the admin secret included, so a page that took over the
 * browser would find them there. Only plain system settings a browser needs to start are passed on.
 */
const BROWSER_ENV_KEYS = [
  "PATH", "HOME", "USER", "LANG", "LC_ALL", "TZ", "TMPDIR", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "FONTCONFIG_PATH", "FONTCONFIG_FILE",
  // Windows, for local runs.
  "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "COMSPEC", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
];

export function browserEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && BROWSER_ENV_KEYS.includes(k.toUpperCase())) out[k] = v;
  return out;
}

let launching: Promise<Browser> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let busy = 0;

async function getBrowser(): Promise<Browser> {
  if (!launching) {
    const exe = executablePath();
    if (!exe) throw new Error("No Chrome or Edge found on this machine. Set GUIDE_BROWSER_PATH.");
    launching = import("playwright-core").then(({ chromium }) =>
      chromium.launch({ executablePath: exe, headless: true, args: ["--disable-blink-features=AutomationControlled", ...extraBrowserArgs()], env: browserEnv() }),
    );
    launching.catch(() => {
      launching = null;
    });
  }
  return launching;
}

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void closeBrowser(), IDLE_CLOSE_MS);
  idleTimer.unref();
}

/** Close the shared browser. Safe to call at any time. */
export async function closeBrowser(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const b = launching;
  launching = null;
  if (b) await b.then((x) => x.close()).catch(() => {});
}

export type RenderResult = { finalUrl: string; status: number | null; html: string; title: string };

/** Hosts already checked as public in this process, so a page's 200 requests are not 200 DNS lookups. */
const publicHosts = new Map<string, Promise<boolean>>();
export function hostIsPublic(url: string): Promise<boolean> {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return Promise.resolve(false);
    host = u.host;
  } catch {
    return Promise.resolve(false);
  }
  let p = publicHosts.get(host);
  if (!p) {
    p = assertPublicUrl(url).then(
      () => true,
      () => false,
    );
    publicHosts.set(host, p);
  }
  return p;
}

/** Run `use` in a fresh context that may only reach public addresses and does not load the `skip` kinds of file. */
async function inFreshContext<T>(url: string, skip: string[], use: (context: BrowserContext) => Promise<T>): Promise<T> {
  await assertPublicUrl(url);
  busy++;
  if (idleTimer) clearTimeout(idleTimer);
  let context: BrowserContext | null = null;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      // The browser's real version: some sites refuse a browser that says it is old ("your browser is not supported").
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Safari/537.36 oauth-guide-research/0.1`,
      locale: "en-US",
      javaScriptEnabled: true,
      acceptDownloads: false,
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      if (skip.includes(req.resourceType())) return route.abort();
      if (!(await hostIsPublic(req.url()))) return route.abort("blockedbyclient");
      return route.continue();
    });
    // Redirects skip the filter above, so every address that answered is checked before anything is kept.
    const answered: Promise<boolean>[] = [];
    context.on("response", (r) => {
      if (/^https?:/i.test(r.url())) answered.push(hostIsPublic(r.url()));
    });
    const result = await use(context);
    if ((await Promise.all(answered)).includes(false)) throw new Error("The page led to an address that is not public.");
    return result;
  } finally {
    await context?.close().catch(() => {});
    busy--;
    if (busy === 0) scheduleIdleClose();
  }
}

/** Load a page in the headless browser and return the HTML after scripts have run. */
export function renderPage(url: string): Promise<RenderResult> {
  return inFreshContext(url, ["image", "media", "font"], async (context) => {
    const page = await context.newPage();
    page.setDefaultTimeout(NAV_TIMEOUT_MS);
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => {});
    // Bot checks such as "Just a moment..." sometimes pass by themselves after a few seconds.
    const challenge = /just a moment|attention required|checking your browser|verify you are human/i;
    if (challenge.test(await page.title().catch(() => ""))) {
      await page
        .waitForFunction((re) => !new RegExp(re, "i").test(document.title), challenge.source, { timeout: CHALLENGE_WAIT_MS })
        .catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => {});
    }
    const html = (await page.content()).slice(0, MAX_HTML);
    return { finalUrl: page.url(), status: res?.status() ?? null, html, title: await page.title().catch(() => "") };
  });
}

/** What can be seen on a page. "Main" leaves out headers, menus and footers, where nearly every site has a Sign in link. */
export type PageSigns = {
  title: string;
  /** Visible text of the main part. */
  text: string;
  headings: string[];
  /** Labels of the buttons and links in the main part. */
  buttons: string[];
  /** Text of open pop-ups, with the labels of their buttons and links. */
  dialogs: { text: string; buttons: string[] }[];
  passwordFields: number;
  /** Fields for an email address or user name. */
  nameFields: number;
  /** Addresses of visible frames large enough to hold a challenge. */
  frames: string[];
};

// A string, not a function: the TypeScript runner adds helper calls to functions that do not exist inside the page.
export const READ_SIGNS = `(() => {
  // Some bot checks break getBoundingClientRect, so there is a second way to measure.
  const box = (el) => el.getBoundingClientRect() || { width: el.offsetWidth, height: el.offsetHeight, bottom: Infinity };
  const visible = (el) => {
    const r = box(el);
    return r.width > 1 && r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const edge = "header,nav,footer,[role=banner],[role=navigation],[role=contentinfo]";
  // Parts of a page can sit in shadow roots, which an ordinary search of the page skips.
  const inEdge = (el) => !!el && (!!el.closest(edge) || inEdge(el.getRootNode().host));
  const main = (el) => !inEdge(el);
  // A Sign in button in a top bar that is not marked as a header. Text there still counts: some pages show only one line.
  const mainButton = (el) => main(el) && box(el).bottom + scrollY > 90;
  const rootsIn = (root) => [root, ...[...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot ? rootsIn(el.shadowRoot) : []))];
  const all = (q, root) => rootsIn(root || document).flatMap((r) => [...r.querySelectorAll(q)]).filter(visible);
  const label = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 200);
  const clickable = "button,a[href],[role=button],input[type=submit]";
  let text = "";
  for (const root of rootsIn(document)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (text.length < 20000 && walk.nextNode()) {
      let el = walk.currentNode.parentElement || root.host;
      while (el && el.parentElement && getComputedStyle(el).display === "contents") el = el.parentElement; // such tags have no size of their own
      const t = walk.currentNode.textContent.replace(/\\s+/g, " ");
      if (t.trim() && el && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(el.tagName) && visible(el) && main(el)) text += t + " ";
    }
  }
  return {
    title: document.title,
    text: text.replace(/\\s+/g, " ").trim(),
    headings: all("h1,h2,[role=heading]").filter(main).map(label).filter(Boolean).slice(0, 10),
    buttons: all(clickable).filter(mainButton).map(label).filter(Boolean).slice(0, 200),
    dialogs: all("dialog[open],[role=dialog],[aria-modal=true]").map((d) => ({ text: label(d), buttons: all(clickable, d).map(label) })).slice(0, 5),
    passwordFields: all("input[type=password]").length,
    nameFields: all("input[type=email],input[autocomplete*=username],input[name*=email i],input[name*=user i],input[name*=login i],input[name*=identifier i]").filter(main).length,
    frames: all("iframe").filter((f) => f.offsetWidth > 200 && f.offsetHeight > 60).map((f) => f.src).filter(Boolean).slice(0, 10),
  };
})()`;

const LOOK_LIMIT_MS = 45_000;
/** Some bot checks print the visitor's IP address, which is this server's. It is covered in the screenshot. */
export const IP_ADDRESS = /\b\d{1,3}(\.\d{1,3}){3}\b|\b([0-9a-f]{1,4}:){4,}[0-9a-f:]+/i;

export type LookResult = { finalUrl: string; status: number | null; signs: PageSigns; screenshot: Buffer | null };

/**
 * Open a page, read what is visible and take a screenshot. Only looks: nothing is typed, clicked, accepted or waited out.
 * Throws when the page does not load.
 */
export function lookAtPage(url: string, opts: { onPage?: (page: Page) => void | Promise<void> } = {}): Promise<LookResult> {
  return inFreshContext(url, ["media"], async (context) => {
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    // A page that is watched live or recorded gets the in-page blur of private values first.
    if (opts.onPage) await context.addInitScript(BLUR_SCRIPT([]));
    const look = async (): Promise<LookResult> => {
      const page = await context.newPage();
      await opts.onPage?.(page);
      page.setDefaultTimeout(NAV_TIMEOUT_MS);
      let status: number | null = null;
      // The status of the page that is finally shown, also when a script moved the browser on.
      page.on("response", (r) => {
        if (r.request().isNavigationRequest() && r.frame() === page.mainFrame() && (r.status() < 300 || r.status() >= 400)) status = r.status();
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
      await page.waitForLoadState("load", { timeout: SETTLE_MS }).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: SETTLE_MS * 2 }).catch(() => {});
      const signs = (await page.evaluate(READ_SIGNS)) as PageSigns;
      const screenshot = await page.screenshot({ type: "jpeg", quality: 80, timeout: 10_000, animations: "disabled", mask: [page.getByText(IP_ADDRESS)] }).catch(() => null);
      return { finalUrl: page.url(), status, signs, screenshot };
    };
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timeout: the page took too long.")), LOOK_LIMIT_MS);
    });
    return Promise.race([look(), limit]).finally(() => clearTimeout(timer));
  });
}
