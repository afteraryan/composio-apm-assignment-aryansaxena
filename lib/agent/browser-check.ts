/**
 * Measures how long the headless browser takes to read a few OAuth docs pages, with Chrome's JavaScript speed-up
 * (the JIT) on and off. Used by /api/admin/browser-check to see the effect of --js-flags=--jitless on the server.
 * No model call, so it costs nothing. The pages are fixed here; a visitor cannot choose them.
 */
import { chromium } from "playwright-core";
import { browserEnv, executablePath, extraBrowserArgs, hostIsPublic } from "./browser";
import { htmlToText } from "./web";

const JITLESS = "--js-flags=--jitless";
export const CHECK_PAGES: [string, string][] = [
  ["Xero", "https://developer.xero.com/documentation/guides/oauth2/auth-flow"],
  ["Google", "https://developers.google.com/identity/protocols/oauth2/web-server"],
  ["Salesforce", "https://help.salesforce.com/s/articleView?id=xcloud.connected_app_create.htm&type=5"],
];

export type CheckRow = { turbo: "on" | "off"; site: string; seconds: number | null; textChars: number | null; error?: string };

async function measure(turbo: "on" | "off", tries: number): Promise<{ rows: CheckRow[]; pureJsMs: number }> {
  const base = extraBrowserArgs().filter((a) => a !== JITLESS);
  const args = ["--disable-blink-features=AutomationControlled", ...base, ...(turbo === "off" ? [JITLESS] : [])];
  const browser = await chromium.launch({ executablePath: executablePath() ?? undefined, headless: true, args, env: browserEnv() });
  const rows: CheckRow[] = [];
  try {
    const warm = await browser.newPage();
    await warm.goto("https://example.com", { timeout: 25_000 }).catch(() => {});
    await warm.close();
    for (const [site, url] of CHECK_PAGES)
      for (let i = 0; i < tries; i++) {
        const context = await browser.newContext({ serviceWorkers: "block" });
        await context.route("**/*", async (route) => {
          const type = route.request().resourceType();
          if (type === "image" || type === "media" || type === "font") return route.abort();
          if (!(await hostIsPublic(route.request().url()))) return route.abort("blockedbyclient");
          return route.continue();
        });
        const page = await context.newPage();
        const t = Date.now();
        try {
          await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
          await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
          const text = htmlToText(await page.content(), page.url()).text;
          rows.push({ turbo, site, seconds: (Date.now() - t) / 1000, textChars: text.length });
        } catch (e) {
          rows.push({ turbo, site, seconds: null, textChars: null, error: String(e).slice(0, 160) });
        } finally {
          await context.close().catch(() => {});
        }
      }
    const p = await browser.newPage();
    const pureJsMs = await p.evaluate(() => {
      const t = performance.now();
      let x = 0;
      for (let i = 0; i < 2e7; i++) x = (x + i * 7) % 1000003;
      return Math.round(performance.now() - t) + (x < 0 ? 1 : 0);
    });
    return { rows, pureJsMs };
  } finally {
    await browser.close().catch(() => {});
  }
}

let running = false;
/** Runs both modes one after the other. Returns null if a check is already running. */
export async function browserCheck(tries = 3) {
  if (running) return null;
  running = true;
  try {
    const on = await measure("on", tries);
    const off = await measure("off", tries);
    return { serverTurbo: extraBrowserArgs().includes(JITLESS) ? "off" : "on", pureJsMs: { on: on.pureJsMs, off: off.pureJsMs }, rows: [...on.rows, ...off.rows] };
  } finally {
    running = false;
  }
}
