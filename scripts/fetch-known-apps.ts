/**
 * Save Composio's public list of OAuth toolkits as the list of known apps that home search suggests.
 * Code only, no model. Run once, then commit data/known-apps.json; the app never fetches this at search time.
 *   npm run known-apps
 *
 * Source: the same page lib/agent/composio.ts reads during a run. It has two tables,
 * "Composio-managed OAuth available" and "Bring your own OAuth app", with one row per toolkit:
 * | [Name](/toolkits/<path>) | `<slug>` | ...
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { MANAGED_AUTH_URL } from "../lib/agent/composio";
import { htmlToText, safeGet } from "../lib/agent/web";

const TOOLKIT_BASE = "https://docs.composio.dev/toolkits/";

async function main() {
  const r = await safeGet(MANAGED_AUTH_URL);
  if (r.status !== 200) throw new Error(`${MANAGED_AUTH_URL} answered ${r.status}`);
  const text = htmlToText(r.body).text;
  const managedAt = text.indexOf("Composio-managed OAuth available (");
  const byo = text.indexOf("Bring your own OAuth app (");
  if (managedAt < 0 || byo < 0) throw new Error("The page no longer has the two toolkit tables. Check the page by hand.");

  const seen = new Set<string>();
  const apps: { name: string; slug: string; url: string; composioSharedApp: boolean }[] = [];
  for (const m of text.matchAll(/\| \[([^\]]+)\]\(\/toolkits\/([^)]+?)(?:\.md)?\) \| `([^`]+)` \|/g)) {
    const [, name, pagePath, slug] = m;
    if (seen.has(slug)) continue;
    seen.add(slug);
    apps.push({ name: name.trim(), slug, url: TOOLKIT_BASE + pagePath, composioSharedApp: (m.index ?? 0) < byo });
  }
  if (apps.length === 0) throw new Error("No toolkit rows found. The table format may have changed.");
  apps.sort((a, b) => a.name.localeCompare(b.name));

  const out = {
    source: MANAGED_AUTH_URL,
    fetchedAt: new Date().toISOString(),
    note: "Composio's public list of toolkits that connect with OAuth. Used only for search suggestions. Refresh with npm run known-apps.",
    count: apps.length,
    apps,
  };
  const file = path.join(process.cwd(), "data", "known-apps.json");
  await fs.writeFile(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`Saved ${apps.length} apps (${apps.filter((a) => a.composioSharedApp).length} with a Composio shared app) to ${file}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
