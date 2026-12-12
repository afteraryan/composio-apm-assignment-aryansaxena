/**
 * Put a saved walkthrough run onto its guide (guide.walkthrough plus screenshots in data/walkthroughs/<slug>/).
 * Calls no model. Usage: tsx scripts/attach-walkthrough.ts data/runs/walkthroughs/airtable-mxi9aosl
 */
import { attachWalkthrough } from "../lib/guide/walkthrough-store";

async function main() {
  for (const dir of process.argv.slice(2)) console.log(`${await attachWalkthrough(dir)}: attached from ${dir}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
