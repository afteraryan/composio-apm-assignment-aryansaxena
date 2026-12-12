/**
 * Run the two checks that need no sign-in on saved guides, without writing the guides again: can an app be
 * created without signing in, and what does the developer console show to a visitor?
 * Usage: tsx scripts/check-provider.ts airtable dropbox        a provider never tried before gets its one registration attempt
 *        tsx scripts/check-provider.ts intercom=https://x.com/y  look at this console address, for a guide that has none
 *        tsx scripts/check-provider.ts --look https://x.com/y  only look at an address; the screenshot goes to console-look.tmp.jpg
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { closeBrowser } from "../lib/agent/browser";
import { lookAtConsole, saveScreenshot } from "../lib/agent/console-look";
import { checkRegistration, selfRegisteringToolkit } from "../lib/agent/registration";
import { consoleLine } from "../lib/guide/console-look";
import { registrationLine } from "../lib/guide/registration";
import { readGuide } from "../lib/guide/store";

async function check(arg: string) {
  const [, slug, consoleUrl] = arg.match(/^([^=]+)(?:=(.+))?$/)!;
  const g = await readGuide(slug);
  if (!g) return console.log(`${slug}: no guide`);
  const p = g.provider;
  let registration = await checkRegistration({ urls: [p.website, p.developerDocsUrl, p.developerConsoleUrl], checks: g.endpointChecks, redirectUri: g.composio.redirectUri ?? null });
  if (registration.result === "allowed") {
    // Older guides have no list of related toolkits, so try Composio's usual address for one.
    const name = `${p.name.replace(/\s*\(.*\)\s*$/, "").trim()} MCP`;
    const guess = { name, url: `https://docs.composio.dev/toolkits/${slug.replace(/-/g, "_")}_mcp` };
    const composioToolkit = await selfRegisteringToolkit([...(g.composio.relatedToolkits ?? []), guess]);
    if (composioToolkit) registration = { ...registration, composioToolkit };
  }
  const { look, image } = await lookAtConsole(consoleUrl ?? p.developerConsoleUrl);
  const consoleLook = await saveScreenshot(slug, look, image);
  // Change only these fields: saveGuide would also write every default an older guide file lacks.
  const file = path.join(process.env.GUIDES_DATA_DIR ?? "data", "guides", `${slug}.json`);
  const raw = JSON.parse(await fs.readFile(file, "utf8"));
  await fs.writeFile(file, JSON.stringify({ ...raw, registration, consoleLook }, null, 2) + "\n", "utf8");
  console.log(`${slug}\n  ${registrationLine(registration)}\n  ${consoleLine(consoleLook)}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--look") {
    const { look, image } = await lookAtConsole(args[1] ?? null);
    if (image) await fs.writeFile("console-look.tmp.jpg", image);
    console.log(JSON.stringify(look, null, 2));
  } else for (const slug of args) await check(slug);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeBrowser());
