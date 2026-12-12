/** Print the prompt a developer gives to their own agent. Usage: npx tsx scripts/agent-prompt.ts slack */
import { agentPrompt } from "../lib/guide/agent-prompt";
import { readGuide } from "../lib/guide/store";

async function main() {
  const g = await readGuide(process.argv[2] ?? "");
  if (!g) throw new Error("Give the slug of a saved guide, for example slack.");
  process.stdout.write(agentPrompt(g, "https://composiooauth.afteraryan.com"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
