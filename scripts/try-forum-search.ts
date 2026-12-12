/**
 * Try the forum search by hand.
 *   npx tsx scripts/try-forum-search.ts https://community.example.com "production approval"
 */
import { searchForum } from "../lib/agent/forums";

async function main() {
  const [site, ...q] = process.argv.slice(2);
  const r = await searchForum(site, q.join(" "));
  if (!r) return console.log("No open search known for", site);
  console.log(`${r.platform}: ${r.hits.length} hits. ${r.note}`);
  for (const h of r.hits.slice(0, 6)) console.log(`- ${h.date} | ${h.title} | ${h.author ?? ""} ${h.role ? `(${h.role})` : ""}\n  ${h.url}\n  ${h.snippet.slice(0, 160)}`);
}
main().catch((e) => console.error(e));
