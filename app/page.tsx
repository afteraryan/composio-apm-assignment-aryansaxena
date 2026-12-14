import Link from "next/link";
import SearchBox from "@/components/SearchBox";
import Logo from "@/components/Logo";
import Meter from "@/components/Meter";
import type { DifficultyLevel, Guide } from "@/lib/guide/schema";
import { readAllGuides } from "@/lib/ui/claims";
import { logoSlug, logoSrc } from "@/lib/ui/format";
import { totalMaxMinutes, totalTimeParts } from "@/lib/guide/time-format";
import { composioSupport } from "@/lib/guide/composio-support";
import { knownPairs, libraryEntry } from "@/lib/search/entries";
import { agentFriendly, mainMethodWorked } from "@/lib/guide/agent-friendly";
import { GoldStar } from "@/components/GoldStar";
import { AgentVerifiedIcon } from "@/components/EvidenceIcons";
import LibraryFilter, { type LibraryItem } from "@/components/LibraryFilter";
import RecentlyViewed from "@/components/home/RecentlyViewed";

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

const isComposio = (g: Guide) => !!g.composio && composioSupport(g.composio) === "shared_app";
const hasTimes = (g: Guide) => g.status !== "no_oauth" && g.status !== "oauth_unknown";

/** The difficulty as the tiles show it: the meter and the word, or a dim hyphen. */
function Level({ g }: { g: Guide }) {
  const level = hasTimes(g) ? g.overallDifficulty?.level : undefined;
  if (!level) return <span className="tile-none">-</span>;
  return (
    <span className={`level-meter level-meter-${level}`}>
      <Meter level={level} />
      <span className="level-word">{LEVEL_TEXT[level]}</span>
    </span>
  );
}

/** One guide in "Recently viewed": logo, name and difficulty. */
function RecentLink({ g }: { g: Guide }) {
  return (
    <Link href={`/guides/${g.slug}`} className="recent-link">
      <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={22} src={logoSrc(g)} />
      <span className="recent-name">{shortName(g.provider.name)}</span>
      <Level g={g} />
    </Link>
  );
}

function Tile({ g }: { g: Guide }) {
  const level = g.overallDifficulty?.level;
  const test = totalTimeParts(g.timing?.test);
  const launch = totalTimeParts(g.timing?.launch);
  const friendly = agentFriendly(g);
  const composio = isComposio(g);
  const starred = mainMethodWorked(g);
  return (
    <Link href={`/guides/${g.slug}`} className={`tile${starred ? " tile-starred" : ""}`}>
      <div className="tile-head">
        <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={32} src={logoSrc(g)} />
        <span className="tile-name">{shortName(g.provider.name)}</span>
        {/* Placed after the name so a screen reader says the name first; CSS puts it at the card's top left corner. */}
        {starred && <GoldStar className="tile-star" />}
        {(friendly || composio) && (
          // Icons only; the words are in the title and the label.
          <span className="tile-tags">
            {friendly && (
              <span className="tile-icon tile-icon-agent" title="Agent-friendly: our agent got an OAuth app for the main API" aria-label="Agent-friendly" role="img">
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
          <dt title="Your own account and a small group of real people can connect">Ready to test</dt>
          <TimeValue t={test} />
          <dt title="Anyone can connect">Ready to launch</dt>
          <TimeValue t={launch} />
        </dl>
      )}
    </Link>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // "Search for another app" on a result card links here with ?focus=search, so typing can start at once.
  const focus = (await searchParams).focus === "search";
  const guides = await readAllGuides();
  guides.sort((a, b) => a.provider.name.localeCompare(b.provider.name));

  const items: LibraryItem[] = guides.map((g) => ({
    key: g.slug,
    name: shortName(g.provider.name),
    level: hasTimes(g) ? (g.overallDifficulty?.level ?? null) : null,
    test: hasTimes(g) ? totalMaxMinutes(g.timing?.test) : null,
    launch: hasTimes(g) ? totalMaxMinutes(g.timing?.launch) : null,
    friendly: agentFriendly(g),
    starred: mainMethodWorked(g),
    composio: isComposio(g),
    tile: <Tile g={g} />,
    href: `/guides/${g.slug}`,
    logo: <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={22} src={logoSrc(g)} />,
    difficulty: <Level g={g} />,
    testText: (hasTimes(g) && totalTimeParts(g.timing?.test)?.value) || "-",
    launchText: (hasTimes(g) && totalTimeParts(g.timing?.launch)?.value) || "-",
  }));
  const recentLinks = Object.fromEntries(guides.map((g) => [g.slug, <RecentLink key={g.slug} g={g} />]));

  return (
    <>
      <h1 className="home-title">OAuth setup guides</h1>
      <SearchBox library={guides.map((g) => libraryEntry(g, logoSrc(g)))} known={knownPairs} autoFocus={focus} />

      <RecentlyViewed links={recentLinks} />
      {guides.length === 0 ? (
        <>
          <h2 className="home-lib">Guides</h2>
          <p className="muted">No guides yet.</p>
        </>
      ) : (
        <LibraryFilter items={items} />
      )}
    </>
  );
}
