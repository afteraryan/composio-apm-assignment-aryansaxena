/**
 * Part of scripts/browser-isolation-check.sh, run as the app user ("node") inside the server image. Starts the browser
 * the two ways the app does (the shared look-only browser and the walkthrough's own profile), and checks that every
 * Chromium process runs as the browser user ("chrome"), which the app user cannot even look into. Made-up values only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { browserEnv, executablePath, extraBrowserArgs, lookAtPage, closeBrowser } from "../lib/agent/browser";

const fail = (why: string): never => {
  console.log(`FAIL: ${why}`);
  process.exit(1);
};

/** Uid and name of every running Chromium process, from /proc (no ps in the slim image). */
function chromiumProcesses(): { pid: string; uid: string }[] {
  const out: { pid: string; uid: string }[] = [];
  for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      const name = /^Name:\s*(\S+)/m.exec(status)?.[1] ?? "";
      if (/chrom/i.test(name)) out.push({ pid, uid: /^Uid:\s*(\d+)/m.exec(status)?.[1] ?? "" });
    } catch {
      // The process ended meanwhile.
    }
  }
  return out;
}

async function main() {
  const chromeUid = readFileSync("/etc/passwd", "utf8").split("\n").find((l) => l.startsWith("chrome:"))?.split(":")[2];
  if (!chromeUid) fail("no chrome user in the image");
  const exe = executablePath();
  if (exe !== "/usr/local/bin/chromium-launch") fail(`the app would start ${exe}, not the launcher`);

  // The look-only browser, through the app's own code, on a public page.
  const seen = await lookAtPage("https://example.com");
  if (!/example/i.test(seen.signs.title)) fail(`the look-only browser did not load the page (title "${seen.signs.title}")`);
  console.log(`ok: the look-only browser loaded a page (title "${seen.signs.title}")`);
  const procs = chromiumProcesses();
  if (!procs.length) fail("no Chromium process found while the browser was open");
  const wrong = procs.filter((p) => p.uid !== chromeUid);
  if (wrong.length) fail(`Chromium processes not running as the browser user: ${JSON.stringify(wrong)}`);
  console.log(`ok: all ${procs.length} Chromium processes run as the browser user (uid ${chromeUid})`);
  // The two users are apart both ways: the app user cannot read a browser process's environment either.
  let readable = true;
  try {
    readFileSync(`/proc/${procs[0].pid}/environ`);
  } catch {
    readable = false;
  }
  if (readable) fail("the app user can read a browser process's environment, so they are not separate users");
  console.log("ok: the app user and the browser user cannot read each other's environment");
  await closeBrowser();

  // The walkthrough's browser: its own profile under /data/browser-profiles.
  const { chromium } = await import("playwright-core");
  const context = await chromium.launchPersistentContext(`/data/browser-profiles/check-${Date.now().toString(36)}`, {
    executablePath: exe ?? undefined,
    headless: true,
    args: extraBrowserArgs(),
    env: browserEnv(),
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://example.com");
  const title = await page.title();
  const procs2 = chromiumProcesses();
  await context.close();
  if (!/example/i.test(title)) fail(`the walkthrough browser did not load the page (title "${title}")`);
  if (procs2.some((p) => p.uid !== chromeUid)) fail("a walkthrough Chromium process does not run as the browser user");
  console.log(`ok: the walkthrough browser loaded a page with its own profile, as the browser user`);
}

main().catch((e) => fail(String(e)));
