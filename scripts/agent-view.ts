/** Print the agent view of a saved guide. Usage: npx tsx scripts/agent-view.ts calendly */
import { agentView } from "../lib/guide/agent-view";
import { readGuide } from "../lib/guide/store";

async function main() {
  const slug = process.argv[2] ?? "";
  const g = await readGuide(slug);
  if (!g) throw new Error("Give the slug of a saved guide, for example calendly.");
  process.stdout.write(agentView(g, `https://composiooauth.afteraryan.com/guides/${slug}`));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
