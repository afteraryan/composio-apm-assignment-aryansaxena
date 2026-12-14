"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Logo from "@/components/Logo";
import Meter from "@/components/Meter";
import type { DifficultyLevel } from "@/lib/guide/schema";
import { knownEntries } from "@/lib/search/parents";
import { suggest, type KnownEntry, type LibraryEntry } from "@/lib/search/suggest";
import { startHref } from "@/lib/ui/start-run";

const LEVEL_TEXT: Record<DifficultyLevel, string> = { easy: "Easy", medium: "Medium", hard: "Hard", very_hard: "Very hard" };

type Row =
  | { kind: "guide"; entry: LibraryEntry; highlight: [number, number] | null; parentShown: boolean; typo: boolean }
  | { kind: "known"; entry: KnownEntry; highlight: [number, number] | null; parentShown: boolean; typo: boolean }
  | { kind: "research"; text: string };

/** Pixelarticons "search", on its 24px grid. */
const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M6 2h8v2H6V2zM4 6V4h2v2H4zm0 8H2V6h2v8zm2 2H4v-2h2v2zm8 0v2H6v-2h8zm2-2h-2v2h2v2h2v2h2v2h2v-2h-2v-2h-2v-2h-2v-2zm0-8h2v8h-2V6zm0 0V4h-2v2h2z" />
  </svg>
);

/** Three dots that pulse in turn, for the moment between a click and the next page. */
export const Dots = () => (
  <span className="sugg-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

/** The name with the typed part brighter. */
function Name({ name, highlight }: { name: string; highlight: [number, number] | null }) {
  if (!highlight) return <span className="sugg-name">{name}</span>;
  const [a, b] = highlight;
  return (
    <span className="sugg-name sugg-name-dim">
      {name.slice(0, a)}
      <span className="sugg-hit">{name.slice(a, b)}</span>
      {name.slice(b)}
    </span>
  );
}

export default function SearchBox({
  library,
  known: knownPairs,
  autoFocus,
  initialInput = "",
}: {
  library: LibraryEntry[];
  known: [string, string][];
  autoFocus?: boolean;
  /** Text already in the box, for example on the page that asks "Did you mean". */
  initialInput?: string;
}) {
  const router = useRouter();
  const id = useId();
  const listId = `${id}-list`;
  const [input, setInput] = useState(initialInput);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** The row that was chosen and is opening, or "button" when the button started it. Null when idle. */
  const [pending, setPending] = useState<number | "button" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = pending !== null;

  const known = useMemo(() => knownEntries(knownPairs), [knownPairs]);
  const result = useMemo(() => suggest(input, library, known), [input, library, known]);
  const rows: Row[] = useMemo(
    () => [
      ...result.guides.map((s) => ({ kind: "guide" as const, entry: s.entry, highlight: s.highlight, parentShown: s.match === "parent", typo: s.match === "typo" })),
      ...result.known.map((s) => ({ kind: "known" as const, entry: s.entry, highlight: s.highlight, parentShown: s.match === "parent", typo: s.match === "typo" })),
      ...(result.research ? [{ kind: "research" as const, text: result.research }] : []),
    ],
    [result],
  );
  // Nothing matched as typed, only names a few letters away: they show as "Did you mean?" and the first is
  // highlighted, so Enter opens it. The Research row stays below for a name that is spelled right.
  const typoMode = rows.some((r) => r.kind !== "research" && r.typo);
  // "/" anywhere on the page, outside a text field, jumps to the search box.
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (typoMode) setActive(0);
  }, [input, typoMode]);
  // While a chosen row is opening the list stays up, so the row can say so.
  const showList = (open || typeof pending === "number") && pending !== "button" && rows.length > 0;
  const optId = (i: number) => `${id}-opt-${i}`;

  // Keep the highlighted row visible when the list scrolls (short screens).
  useEffect(() => {
    if (showList && active >= 0) document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, showList]);

  /** Open the "Finding <name>" page at once; it starts the run the same way the button always has (app/start/page.tsx). */
  function start(text: string, from: number | "button") {
    setError(null);
    setPending(from);
    router.push(startHref(text));
  }

  function choose(i: number) {
    if (busy) return;
    const row = rows[i];
    setActive(i);
    if (row.kind === "guide") {
      setPending(i);
      setInput(row.entry.name);
      router.push(`/guides/${row.entry.slug}`);
      return;
    }
    const text = row.kind === "known" ? row.entry.name : row.text;
    start(text, i);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (busy) {
      if (e.key === "Enter") e.preventDefault();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (rows.length === 0) return;
      e.preventDefault();
      if (!showList) {
        setOpen(true);
        setActive(e.key === "ArrowDown" ? 0 : rows.length - 1);
        return;
      }
      // Moving past either end returns to the text field (no row highlighted).
      const next = e.key === "ArrowDown" ? active + 1 : active - 1;
      setActive(next >= rows.length ? -1 : next < -1 ? rows.length - 1 : next);
    } else if (e.key === "Enter" && showList && active >= 0) {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!busy && input.trim()) start(input, "button");
  }

  const guideRows = rows.slice(0, result.guides.length);
  const knownRows = rows.slice(result.guides.length, result.guides.length + result.known.length);
  const researchIndex = result.research ? rows.length - 1 : -1;
  const count = result.guides.length + result.known.length;
  const both = guideRows.length > 0 && knownRows.length > 0;
  // Each group is named when both are present; with one group the rows speak for themselves.
  const headings = both;

  const pendingText = (row: Row) => (row.kind === "guide" ? "Opening" : "Starting");

  /** The right-hand status of a row: difficulty, "Not researched", or the opening state. */
  const status = (row: Row, i: number) => {
    if (pending === i) {
      return (
        <span className="sugg-status sugg-status-pending">
          {pendingText(row)}
          <Dots />
        </span>
      );
    }
    // Enter researches the typed text when no row is highlighted, so the hint shows then and when this row is highlighted.
    if (row.kind === "research") return (active === -1 || active === i) ? <kbd className="sugg-key" aria-hidden="true">Enter</kbd> : null;
    // Under its own heading the group already says it; repeat it per row only when there is no heading.
    // A highlighted "Did you mean" row is what Enter opens, so it carries the hint.
    const enter = row.typo && active === i ? <kbd className="sugg-key sugg-key-inline" aria-hidden="true">Enter</kbd> : null;
    if (row.kind === "known") return headings || row.typo ? enter : <span className="sugg-status sugg-status-known">Not researched</span>;
    const e = row.entry;
    if (e.noOauth) return <span className="sugg-status">No OAuth</span>;
    if (e.oauthUnknown) return <span className="sugg-status">OAuth unknown</span>;
    if (!e.level) return enter;
    return (
      <span className="sugg-status">
        <span className={`level-meter level-meter-${e.level}`}>
          <Meter level={e.level} />
          <span className="sugg-level-word">{LEVEL_TEXT[e.level]}</span>
        </span>
        {enter}
      </span>
    );
  };

  const renderRow = (row: Row, i: number) => {
    const selected = i === active;
    const cls = ["sugg-row", `sugg-${row.kind}`, selected && "is-active", pending === i && "is-pending"].filter(Boolean).join(" ");
    const common = {
      id: optId(i),
      role: "option" as const,
      "aria-selected": selected,
      "aria-disabled": busy || undefined,
      className: cls,
      // Keep focus in the text field so the list does not close before the click lands.
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onClick: () => choose(i),
      onMouseMove: () => !busy && active !== i && setActive(i),
    };
    if (row.kind === "research") {
      return (
        <li key="research" {...common}>
          <span className="sugg-tile sugg-tile-action" aria-hidden="true">
            <SearchIcon />
          </span>
          <span className="sugg-text">
            <span className="sugg-name">
              Research <span className="sugg-typed">&ldquo;{row.text}&rdquo;</span>
            </span>
            <span className="sugg-sub">New guide, about 10 to 12 minutes</span>
          </span>
          {status(row, i)}
        </li>
      );
    }
    const e = row.entry;
    return (
      <li key={`${row.kind}-${e.slug}`} {...common}>
        {row.kind === "guide" ? (
          <Logo slug={e.slug} name={e.name} size={24} src={(e as LibraryEntry).logo} />
        ) : (
          <span className="sugg-tile sugg-tile-empty" aria-hidden="true" />
        )}
        <span className="sugg-text">
          <Name name={e.name} highlight={row.highlight} />
          {row.parentShown && e.parent && <span className="sugg-parent">{e.parent}</span>}
          {row.typo && <span className="sugg-sub">{row.kind === "guide" ? "In the library" : "No guide yet"}</span>}
        </span>
        {status(row, i)}
      </li>
    );
  };

  const g1 = `${id}-g1`;
  const g2 = `${id}-g2`;

  return (
    <form onSubmit={submit} className="search">
      <label htmlFor={`${id}-input`}>App name or website</label>
      <div className="search-row">
        <div className="search-field">
          <input
            ref={inputRef}
            id={`${id}-input`}
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? optId(active) : undefined}
            value={input}
            readOnly={busy}
            onChange={(e) => {
              setInput(e.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onFocus={() => {
              setOpen(true);
              if (typoMode && !busy) setActive(0);
            }}
            onBlur={() => {
              setOpen(false);
              if (!busy) setActive(-1);
            }}
            onKeyDown={onKeyDown}
            placeholder="Slack, Google Sheets or notion.so"
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            required
          />
          {!input && (
            <kbd className="search-kbd" aria-hidden="true" title="Press / to search">
              /
            </kbd>
          )}
          <div className={`sugg-pop${busy ? " is-busy" : ""}`} hidden={!showList}>
            <div id={listId} role="listbox" aria-label="Suggestions" className={`sugg-list${both ? " has-both" : ""}`}>
              {typoMode && (
                <ul role="group" className="sugg-group-typo" aria-labelledby={`${id}-g0`}>
                  <li role="presentation" id={`${id}-g0`} className="sugg-heading sugg-heading-typo">
                    Did you mean?
                  </li>
                  {[...guideRows, ...knownRows].map((r, i) => renderRow(r, i))}
                </ul>
              )}
              {!typoMode && guideRows.length > 0 && (
                <ul role="group" className="sugg-group-lib" aria-labelledby={headings ? g1 : undefined} aria-label={headings ? undefined : "In the library"}>
                  {headings && (
                    <li role="presentation" id={g1} className="sugg-heading">
                      In the library
                    </li>
                  )}
                  {guideRows.map((r, i) => renderRow(r, i))}
                </ul>
              )}
              {!typoMode && knownRows.length > 0 && (
                <ul role="group" className="sugg-group-known" aria-labelledby={headings ? g2 : undefined} aria-label={headings ? undefined : "Not researched yet"}>
                  {headings && (
                    <li role="presentation" id={g2} className="sugg-heading">
                      Not researched yet
                    </li>
                  )}
                  {knownRows.map((r, i) => renderRow(r, result.guides.length + i))}
                </ul>
              )}
              {researchIndex >= 0 && (
                <ul role="group" aria-label="Research a new app" className={`sugg-group-research${count > 0 ? " has-above" : ""}`}>
                  {renderRow(rows[researchIndex], researchIndex)}
                </ul>
              )}
            </div>
          </div>
        </div>
        {/* While anything is opening, the button says the same as the chosen row, so the click is acknowledged in both places. */}
        <button type="submit" className={`btn search-btn${busy ? " is-pending" : ""}`} disabled={busy || !input.trim()}>
          {busy ? (
            <>
              {typeof pending === "number" && rows[pending] ? pendingText(rows[pending]) : "Starting"}
              <Dots />
            </>
          ) : (
            "Research this app"
          )}
        </button>
      </div>
      <p className="sr-only" aria-live="polite">
        {busy
          ? typeof pending === "number" && rows[pending]?.kind === "guide"
            ? "Opening the guide."
            : "Starting research."
          : showList
            ? count === 0
              ? "No saved or known apps match. Press Enter to research it."
              : `${count} suggestion${count === 1 ? "" : "s"}.`
            : ""}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
