import Link from "next/link";
import SearchBox from "@/components/SearchBox";
import Logo from "@/components/Logo";
import Meter from "@/components/Meter";
import type { DifficultyLevel, Guide } from "@/lib/guide/schema";
import { readAllGuides } from "@/lib/ui/claims";
import { logoSlug, logoSrc } from "@/lib/ui/format";
import { totalTimeParts } from "@/lib/guide/time-format";
import { composioSupport } from "@/lib/guide/composio-support";
import { knownPairs, libraryEntry } from "@/lib/search/entries";
import { agentFriendly } from "@/lib/guide/agent-friendly";
import { AgentVerifiedIcon } from "@/components/EvidenceIcons";
import LibraryFilter from "@/components/LibraryFilter";

export const dynamic = "force-dynamic";

const LEVEL_TEXT: Record<DifficultyLevel, string> = { easy: "Easy", medium: "Medium", hard: "Hard", very_hard: "Very hard" };

/** The name without a bracketed note, so "Gmail (Google Cloud OAuth)" fits the tile. The guide page keeps the full name. */
const shortName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "") || name;

/** A missing value: a plain hyphen in the dim colour, announced as "No value yet". */
function None() {
  return (
    <dd className="tile-none">
      <span aria-label="No value yet" role="img">
        -
      </span>
    </dd>
  );
}

/** Total time to a moment, the same value the guide page shows, with its note in small type. */
function TimeValue({ t }: { t: ReturnType<typeof totalTimeParts> }) {
  if (!t) return <None />;
  return (
    <dd>
      {t.value}
      {t.note && <span className="tile-time-note">{t.note}</span>}
    </dd>
  );
}

function Tile({ g }: { g: Guide }) {
  const level = g.overallDifficulty?.level;
  const test = totalTimeParts(g.timing?.test);
  const launch = totalTimeParts(g.timing?.launch);
  const friendly = agentFriendly(g);
  const composio = !!g.composio && composioSupport(g.composio) === "shared_app";
  return (
    <li data-agent-friendly={friendly || undefined}>
      <Link href={`/guides/${g.slug}`} className="tile">
        <div className="tile-head">
          <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={32} src={logoSrc(g)} />
          <span className="tile-name">{shortName(g.provider.name)}</span>
          {(friendly || composio) && (
            // Icons only; the words are in the title and the label.
            <span className="tile-tags">
              {friendly && (
                <span className="tile-icon tile-icon-agent" title="Agent-friendly: our agent got at least one setup method to work" aria-label="Agent-friendly" role="img">
                  <AgentVerifiedIcon small />
                </span>
              )}
              {composio && (
                <span className="tile-icon" title="Composio supported: Composio has a shared app for this provider" aria-label="Composio supported" role="img">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/composio-icon.svg" alt="" width={12} height={12} />
                </span>
              )}
            </span>
          )}
        </div>
        {g.status === "no_oauth" || g.status === "oauth_unknown" ? (
          <p className="tile-note">{g.status === "no_oauth" ? "No OAuth for third-party apps" : "Not known whether it offers OAuth"}</p>
        ) : (
          <dl className="tile-rows">
            <dt>Setup difficulty</dt>
            {level ? (
              <dd>
                <span className={`level-meter level-meter-${level}`}>
                  <Meter level={level} />
                  <span className="level-word">{LEVEL_TEXT[level]}</span>
                </span>
              </dd>
            ) : (
              <None />
            )}
            <dt>Ready to test</dt>
            <TimeValue t={test} />
            <dt>Ready to launch</dt>
            <TimeValue t={launch} />
          </dl>
        )}
      </Link>
    </li>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // "Search for another app" on a result card links here with ?focus=search, so typing can start at once.
  const focus = (await searchParams).focus === "search";
  const guides = await readAllGuides();
  guides.sort((a, b) => a.provider.name.localeCompare(b.provider.name));

  return (
    <>
      <h1>How hard is it to register an OAuth app with a provider?</h1>
      <p>
        Before your app can ask a user for access to their Slack, Google or Xero data, you register an OAuth app with that provider. Search the
        provider to get the difficulty, the time, the steps and how far to trust each statement.
      </p>
      <SearchBox library={guides.map((g) => libraryEntry(g, logoSrc(g)))} known={knownPairs} autoFocus={focus} />
      <p className="muted small">A new guide usually takes 10 to 12 minutes. You can read it after about 6, while our agent tries its steps.</p>

      <h2>Guides in the library</h2>
      {guides.length === 0 ? (
        <p>There are no guides yet. Search for a provider above to create the first one.</p>
      ) : (
        <>
          <p className="muted small">Ready to test: your own account and a small group of real people can connect. Ready to launch: anyone can connect.</p>
          {guides.some(agentFriendly) ? (
            <LibraryFilter>
              <ul className="library">
                {guides.map((g) => (
                  <Tile key={g.slug} g={g} />
                ))}
              </ul>
            </LibraryFilter>
          ) : (
            <ul className="library">
              {guides.map((g) => (
                <Tile key={g.slug} g={g} />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
