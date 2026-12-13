/**
 * Work out Composio's answer again for saved guides, from Composio's public docs (free GET requests, no model), and
 * write back only the guide's `composio` field. Prints the old and new sentence for every guide.
 *   npx tsx scripts/recheck-composio.ts                       every guide in data/guides
 *   npx tsx scripts/recheck-composio.ts xero granola          only these
 *   npx tsx scripts/recheck-composio.ts --dry-run             print only, write nothing
 *   npx tsx scripts/recheck-composio.ts https://site/api/guides/granola   a guide from a URL: printed only, never written
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { checkComposio } from "../lib/agent/composio";
import { RunContext } from "../lib/agent/context";
import { safeGet } from "../lib/agent/web";
import type { ComposioAnswer } from "../lib/guide/schema";

type Saved = { slug: string; provider: { name: string }; composio: ComposioAnswer };

async function newAnswer(g: Saved): Promise<ComposioAnswer> {
  const c = await checkComposio(new RunContext(() => {}), g.slug, g.provider.name);
  // The same fields a run saves (lib/agent/run.ts).
  return { ...c.answer, redirectUri: c.redirectUri, relatedToolkits: c.relatedToolkits };
}

function show(slug: string, before: ComposioAnswer, after: ComposioAnswer, note: string) {
  const same = before.answer === after.answer;
  console.log(`${slug}: ${after.support}${note}`);
  console.log(same ? `  unchanged: ${after.answer}` : `  old: ${before.answer}\n  new: ${after.answer}`);
  if ((before.redirectUri ?? null) !== (after.redirectUri ?? null)) console.log(`  redirect URI: ${before.redirectUri ?? "none"} -> ${after.redirectUri ?? "none"}`);
  if (before.claim.evidence.label !== after.claim.evidence.label) console.log(`  claim label: ${before.claim.evidence.label} -> ${after.claim.evidence.label}`);
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const names = args.filter((a) => !a.startsWith("--"));
  const urls = names.filter((a) => /^https?:\/\//.test(a));
  const only = names.filter((a) => !urls.includes(a));

  for (const url of urls) {
    const r = await safeGet(url, "application/json");
    if (r.status !== 200) {
      console.log(`${url}: answered ${r.status}`);
      continue;
    }
    const g = JSON.parse(r.body) as Saved;
    show(`${g.slug} (from ${url}, not written)`, g.composio, await newAnswer(g), "");
  }
  if (urls.length > 0 && only.length === 0) return;

  const dir = path.join(process.env.GUIDES_DATA_DIR ?? "data", "guides");
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json") && (only.length === 0 || only.includes(f.replace(/\.json$/, ""))));
  for (const f of files) {
    const file = path.join(dir, f);
    const text = await fs.readFile(file, "utf8");
    const raw = JSON.parse(text) as Saved & Record<string, unknown>;
    const after = await newAnswer(raw);
    // The check times always differ, so they do not count as a change.
    const plain = (c: ComposioAnswer) => JSON.stringify(c, (k, v) => (k === "checkedAt" ? undefined : v));
    const changed = plain(after) !== plain(raw.composio);
    show(raw.slug, raw.composio, after, changed ? (dry ? " (not written: dry run)" : " (written)") : " (no change)");
    if (!changed || dry) continue;
    // Change only this field: saveGuide would also write every default an older guide file lacks.
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    await fs.writeFile(file, JSON.stringify({ ...raw, composio: after }, null, 2).replace(/\n/g, eol) + eol, "utf8");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
