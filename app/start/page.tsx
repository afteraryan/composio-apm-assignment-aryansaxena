/**
 * The page "Research" opens at once. It shows the search box with the typed name and asks the server to start the run
 * (which first works out what the app is, about 10 seconds), then replaces itself with the run page or the saved guide.
 * When the server asks a question instead (a likely misspelling, or no app found by that name) or refuses the text,
 * the answer shows under the search box, so the name can be corrected in place (components/StartFlow.tsx).
 */
import StartFlow from "@/components/StartFlow";
import { readAllGuides } from "@/lib/ui/claims";
import { logoSrc } from "@/lib/ui/format";
import { knownPairs, libraryEntry } from "@/lib/search/entries";

export const dynamic = "force-dynamic";

type Params = Promise<{ q?: string | string[]; refresh?: string; exact?: string }>;

export default async function StartPage({ searchParams }: { searchParams: Params }) {
  const p = await searchParams;
  const name = (Array.isArray(p.q) ? p.q[0] : (p.q ?? "")).trim();
  const guides = await readAllGuides();
  return (
    <main className="wrap start-page">
      <StartFlow
        name={name}
        refresh={p.refresh === "1"}
        exact={p.exact === "1"}
        library={guides.map((g) => libraryEntry(g, logoSrc(g)))}
        known={knownPairs}
      />
    </main>
  );
}
