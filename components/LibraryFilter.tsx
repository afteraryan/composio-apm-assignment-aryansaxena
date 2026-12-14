"use client";
/**
 * The library's filter and sort bar and the tiles it controls. Tiles are rendered on the server and passed in with the
 * values they are filtered and sorted by.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { DifficultyLevel } from "@/lib/guide/schema";
import Link from "next/link";
import { AgentVerifiedIcon } from "@/components/EvidenceIcons";
import { GoldStar } from "@/components/GoldStar";

export type LibraryItem = {
  key: string;
  name: string;
  level: DifficultyLevel | null;
  /** Longest total time in minutes, null when unknown. */
  test: number | null;
  launch: number | null;
  friendly: boolean;
  /** Our agent got an OAuth app by the guide's main steps: first under every sort, with a gold star. */
  starred: boolean;
  composio: boolean;
  tile: ReactNode;
  /** For the list view. */
  href: string;
  logo: ReactNode;
  difficulty: ReactNode;
  testText: string;
  launchText: string;
};

type View = "grid" | "list";
const VIEW_KEY = "library-view";

const LEVELS: { id: DifficultyLevel; label: string }[] = [
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
  { id: "very_hard", label: "Very hard" },
];
const RANK: Record<DifficultyLevel, number> = { easy: 0, medium: 1, hard: 2, very_hard: 3 };

type SortId = "name" | "name-desc" | "easiest" | "hardest" | "fastest-test" | "fastest-launch" | "slowest-launch";
const SORTS: { id: SortId; label: string }[] = [
  { id: "name", label: "Name (A to Z)" },
  { id: "name-desc", label: "Name (Z to A)" },
  { id: "easiest", label: "Easiest first" },
  { id: "hardest", label: "Hardest first" },
  { id: "fastest-test", label: "Fastest to test" },
  { id: "fastest-launch", label: "Fastest to launch" },
  { id: "slowest-launch", label: "Slowest to launch" },
];

/** Compare two values that may be unknown: unknown always goes last, whichever way the sort runs. */
function byValue(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

function sortItems(items: LibraryItem[], sort: SortId): LibraryItem[] {
  const byName = (a: LibraryItem, b: LibraryItem) => a.name.localeCompare(b.name);
  const rank = (i: LibraryItem) => (i.level ? RANK[i.level] : null);
  const cmp: Record<SortId, (a: LibraryItem, b: LibraryItem) => number> = {
    name: byName,
    "name-desc": (a, b) => -byName(a, b),
    easiest: (a, b) => byValue(rank(a), rank(b), 1) || byName(a, b),
    hardest: (a, b) => byValue(rank(a), rank(b), -1) || byName(a, b),
    "fastest-test": (a, b) => byValue(a.test, b.test, 1) || byName(a, b),
    "fastest-launch": (a, b) => byValue(a.launch, b.launch, 1) || byName(a, b),
    "slowest-launch": (a, b) => byValue(a.launch, b.launch, -1) || byName(a, b),
  };
  // Starred guides come first whatever the sort (Aryan, 14 December 2026); the sort applies within each group.
  return [...items].sort((a, b) => Number(b.starred) - Number(a.starred) || cmp[sort](a, b));
}

/** A button that opens a small panel under it; closes on a click outside or Escape. */
function Dropdown({ label, active, children }: { label: ReactNode; active?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        ref.current?.querySelector<HTMLButtonElement>(".lf-btn")?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="lf-drop" ref={ref}>
      <button type="button" className={`lf-btn${active ? " is-active" : ""}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label}
        <svg className="lf-chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="lf-panel" id={id}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Tick() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 6.2 5 8.6 9.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function GridIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <rect x="1" y="1" width="5" height="5" rx=".5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <rect x="8" y="1" width="5" height="5" rx=".5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <rect x="1" y="8" width="5" height="5" rx=".5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <rect x="8" y="8" width="5" height="5" rx=".5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M1 2.5h12M1 7h12M1 11.5h12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function ListView({ items }: { items: LibraryItem[] }) {
  return (
    <div className="lv-table-wrap">
      <table className="lib-table">
        <thead>
          <tr>
            <th scope="col">App</th>
            <th scope="col">Difficulty</th>
            <th scope="col" className="col-test" title="Your own account and a small group of real people can connect">
              Ready to test
            </th>
            <th scope="col" title="Anyone can connect">
              Ready to launch
            </th>
            <th scope="col" className="col-tags">
              <span className="sr-only">Agent-friendly and Composio supported</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.key} className={i.starred ? "lib-row-starred" : undefined}>
              <th scope="row">
                <Link href={i.href} className="lib-row-link">
                  {i.logo}
                  <span>{i.name}</span>
                  {i.starred && <GoldStar className="lib-star" />}
                </Link>
              </th>
              <td>{i.difficulty}</td>
              <td className="col-test">{i.testText}</td>
              <td>{i.launchText}</td>
              <td className="col-tags">
                <span className="lib-tags">
                  {i.friendly ? (
                    <span className="tile-icon tile-icon-agent" title="Agent-friendly: our agent got an OAuth app for the main API" aria-label="Agent-friendly" role="img">
                      <AgentVerifiedIcon small />
                    </span>
                  ) : (
                    <span />
                  )}
                  {i.composio ? (
                    <span className="tile-icon" title="Composio supported: Composio has a shared app for this provider" aria-label="Composio supported" role="img">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/composio-icon.svg" alt="" width={12} height={12} />
                    </span>
                  ) : (
                    <span />
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LibraryFilter({ items }: { items: LibraryItem[] }) {
  const [friendlyOnly, setFriendlyOnly] = useState(false);
  const [composioOnly, setComposioOnly] = useState(false);
  // Empty means "All".
  const [levels, setLevels] = useState<DifficultyLevel[]>([]);
  const [sort, setSort] = useState<SortId>("name");
  const [view, setView] = useState<View>("grid");
  // The chosen view is remembered in this browser.
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {}
  }, []);
  const pickView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };

  // The difficulty counts follow the other filters, so each button says how many guides it would show.
  const base = useMemo(() => items.filter((i) => (!friendlyOnly || i.friendly) && (!composioOnly || i.composio)), [items, friendlyOnly, composioOnly]);
  const shown = useMemo(() => sortItems(base.filter((i) => levels.length === 0 || (i.level !== null && levels.includes(i.level))), sort), [base, levels, sort]);
  const levelsInLibrary = LEVELS.filter((l) => items.some((i) => i.level === l.id));

  const toggleLevel = (l: DifficultyLevel) =>
    setLevels((cur) => {
      const next = cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l];
      // Every level picked is the same as All.
      return next.length === levelsInLibrary.length ? [] : next;
    });
  const levelLabel =
    levels.length === 0 ? "All" : levels.length <= 2 ? LEVELS.filter((l) => levels.includes(l.id)).map((l) => l.label).join(", ") : `${levels.length} selected`;
  const anyFriendly = items.some((i) => i.friendly);
  const anyComposio = items.some((i) => i.composio);
  const filtered = friendlyOnly || composioOnly || levels.length > 0;

  return (
    <>
      <h2 className="home-lib">
        Guides{" "}
        <span className="home-lib-n" aria-live="polite">
          {filtered ? `${shown.length} of ${items.length}` : items.length}
        </span>
      </h2>
      <div className="lf-bar">
        <div className="lf-filters" role="group" aria-label="Filter guides">
          <Dropdown label={<>Difficulty: <b>{levelLabel}</b></>} active={levels.length > 0}>
            {() => (
              <fieldset className="lf-checks">
                <legend className="sr-only">Difficulty</legend>
                <label className="lf-check">
                  <input type="checkbox" checked={levels.length === 0} onChange={() => setLevels([])} />
                  <span className="lf-box" aria-hidden="true">
                    <Tick />
                  </span>
                  All
                  <span className="lf-n">{base.length}</span>
                </label>
                <hr />
                {levelsInLibrary.map((l) => (
                  <label key={l.id} className="lf-check">
                    <input type="checkbox" checked={levels.includes(l.id)} onChange={() => toggleLevel(l.id)} />
                    <span className="lf-box" aria-hidden="true">
                      <Tick />
                    </span>
                    {l.label}
                    <span className="lf-n">{base.filter((i) => i.level === l.id).length}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </Dropdown>
          {anyFriendly && (
            <button type="button" className="lf-chip" aria-pressed={friendlyOnly} onClick={() => setFriendlyOnly((v) => !v)} title="Our agent got an OAuth app for the main API">
              <AgentVerifiedIcon small /> Agent-friendly
            </button>
          )}
          {anyComposio && (
            <button type="button" className="lf-chip" aria-pressed={composioOnly} onClick={() => setComposioOnly((v) => !v)} title="Composio has a shared app for this provider">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/composio-icon.svg" alt="" width={12} height={12} /> Composio supported
            </button>
          )}
          {filtered && (
            <button
              type="button"
              className="lf-clear"
              onClick={() => {
                setFriendlyOnly(false);
                setComposioOnly(false);
                setLevels([]);
              }}
            >
              Clear
            </button>
          )}
        </div>
        <div className="lf-right">
          <div className="lf-view" role="group" aria-label="View">
            <button type="button" aria-pressed={view === "grid"} onClick={() => pickView("grid")} title="Grid">
              <GridIcon />
              <span className="sr-only">Grid</span>
            </button>
            <button type="button" aria-pressed={view === "list"} onClick={() => pickView("list")} title="List">
              <ListIcon />
              <span className="sr-only">List</span>
            </button>
          </div>
          <Dropdown label={<>Sort: <b>{SORTS.find((s) => s.id === sort)!.label}</b></>}>
            {(close) => (
              <ul className="lf-sort" role="listbox" aria-label="Sort guides">
                {SORTS.map((s) => (
                  <li key={s.id} role="option" aria-selected={s.id === sort}>
                    <button
                      type="button"
                      onClick={() => {
                        setSort(s.id);
                        close();
                      }}
                    >
                      <span className="lf-tick" aria-hidden="true">{s.id === sort && <Tick />}</span>
                      {s.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Dropdown>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="lf-empty">No guides match these filters.</p>
      ) : view === "list" ? (
        <ListView items={shown} />
      ) : (
        <ul className="library">
          {shown.map((i) => (
            <li key={i.key} className="library-item">
              {i.tile}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
