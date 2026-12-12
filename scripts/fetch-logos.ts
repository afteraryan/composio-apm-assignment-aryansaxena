/**
 * Save the provider's real logo for every saved guide that does not have one yet. Code only, no model.
 *   npm run logos            only guides without a logo
 *   npm run logos -- --all   fetch again for every guide
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fetchLogo } from "../lib/agent/logo";
import { readGuide, saveGuide } from "../lib/guide/store";
import { outcomeOf } from "../lib/guide/outcome";

async function main() {
  const all = process.argv.includes("--all");
  const dir = path.join(process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data"), "guides");
  const slugs = (await fs.readdir(dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  let missing = 0;
  for (const slug of slugs) {
    const g = await readGuide(slug);
    if (!g || outcomeOf(g) === "provider_not_found") continue;
    if (g.logo && !all) continue;
    const logo = await fetchLogo(slug, [g.provider.website, g.provider.developerDocsUrl, g.provider.developerConsoleUrl]);
    if (!logo) missing++;
    console.log(`${slug.padEnd(22)} ${logo ? `${logo.file}  from ${logo.sourceUrl}` : "NO LOGO FOUND"}`);
    await saveGuide({ ...g, logo });
  }
  console.log(missing ? `${missing} guide(s) without a logo.` : "Every guide has a logo.");
}
main();
