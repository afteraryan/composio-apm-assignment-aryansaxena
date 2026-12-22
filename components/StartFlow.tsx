"use client";
/**
 * What the "Finding" page shows: the search box with the typed name, and under it the state of the request.
 * While the server checks the name: a card listing the checks. When it asks a question: "Did you mean" (a likely
 * misspelling) or "We could not find an app" with a box for its website. When it refuses: a red box with the reason.
 * A started run or a saved guide replaces the page.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import SearchBox, { Dots } from "@/components/SearchBox";
import { track } from "@/lib/analytics/client";
import Logo from "@/components/Logo";
import type { Ask } from "@/lib/agent/triage";
import type { LibraryEntry } from "@/lib/search/suggest";
import { requestRun, startHref } from "@/lib/ui/start-run";

/** Pixelarticons-style question mark, as on the not-found card. */
const QuestionIcon = ({ size = 22 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M8 4h8v2H8zM6 6h2v4H6zm10 0h2v4h-2zm-4 4h4v2h-4zm-2 2h2v4h-2zm0 6h2v2h-2z" />
  </svg>
);

/** Exclamation mark on the same grid. */
const ExclamationIcon = ({ size = 14 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M11 3h2v12h-2zm0 15h2v3h-2z" />
  </svg>
);

/** The first letter of a name in a square, for an app with no logo yet. */
const LetterTile = ({ name }: { name: string }) => (
  <span className="ask-letter" aria-hidden="true">
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** The search box as it looks while the request runs: the name, read only, and the button saying it is checking. */
function CheckingBox({ name }: { name: string }) {
  return (
    <div className="search">
      <label htmlFor="checking-input">App name or website</label>
      <div className="search-row">
        <div className="search-field">
          <input id="checking-input" value={name} readOnly />
        </div>
        <button type="button" className="btn search-btn is-pending" disabled>
          Checking
          <Dots />
        </button>
      </div>
    </div>
  );
}

function CheckingCard({ name }: { name: string }) {
  return (
    <section className="ask-card" aria-live="polite">
      <h1 className="ask-title ask-title-small">Checking that {name} is a real app</h1>
      <ul className="ask-steps">
        <li>
          <span className="ask-step-mark ask-step-done">&#10003;</span>Looked in the library: no guide called {name}
        </li>
        <li className="ask-step-now">
          <span className="ask-step-mark">&#8226;</span>
          <span>
            Searching the web for the name
            <Dots />
          </span>
        </li>
        <li className="ask-step-later">
          <span className="ask-step-mark">&#8226;</span>Then: start the guide, or ask what you meant
        </li>
      </ul>
      <p className="ask-hint">Takes about 10 seconds.</p>
    </section>
  );
}

function DidYouMeanCard({ ask, library }: { ask: Extract<Ask, { type: "did_you_mean" }>; library: LibraryEntry[] }) {
  const entry = ask.inLibrary ? library.find((l) => l.slug === ask.slug) : undefined;
  return (
    <section className="ask-card ask-card-neutral">
      <div className="ask-top">
        {entry ? <Logo slug={entry.slug} name={entry.name} size={40} src={entry.logo} /> : <LetterTile name={ask.name} />}
        <div>
          <h1 className="ask-title">Did you mean {ask.name}?</h1>
          <p className="ask-sum">
            {ask.inLibrary ? (
              <>
                You typed {ask.typed}. There is a {ask.name} guide in the library.
              </>
            ) : ask.website ? (
              <span className="ask-mono">{ask.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</span>
            ) : (
              <>
                You typed {ask.typed}. {ask.name} has no guide yet.
              </>
            )}
          </p>
        </div>
      </div>
      {ask.about && <p className="ask-about">{ask.about}</p>}
      <div className="ask-actions">
        {ask.inLibrary ? (
          <Link className="btn ask-btn" href={`/guides/${ask.slug}`}>
            Open the {ask.name} guide
          </Link>
        ) : (
          <Link className="btn ask-btn" href={startHref(ask.name)}>
            Research {ask.name}
          </Link>
        )}
        <Link className="btn btn-light ask-btn" href={startHref(ask.typed, { exact: true })}>
          No, research {ask.typed}
        </Link>
      </div>
      {!ask.inLibrary && <p className="ask-hint">Research {ask.name} makes a new guide in about 10 to 12 minutes.</p>}
    </section>
  );
}

function NeedLinkCard({ ask, message }: { ask: Extract<Ask, { type: "need_link" }>; message: string }) {
  const router = useRouter();
  const [link, setLink] = useState("");
  // The message is one sentence about the name and one about the link; the title says the first.
  const rest = message.replace(/^[^.]*\.\s*/, "");
  return (
    <section className="ask-card ask-card-amber">
      <div className="ask-top">
        <span className="ask-icon">
          <QuestionIcon />
        </span>
        <div>
          <h1 className="ask-title">We could not find an app called {ask.typed}</h1>
          <p className="ask-sum">{rest}</p>
        </div>
      </div>
      <form
        className="search ask-link"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) router.push(startHref(link));
        }}
      >
        <label htmlFor="ask-link-input">Link to its website</label>
        <div className="search-row">
          <div className="search-field">
            <input id="ask-link-input" type="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} required />
          </div>
          <button className="btn search-btn" type="submit" disabled={!link.trim()}>
            Look again
          </button>
        </div>
      </form>
      <div className="ask-actions">
        <Link className="btn btn-light ask-btn" href="/">
          Search for another app
        </Link>
      </div>
    </section>
  );
}

/** A real website with nothing to sign in to. The visitor may still ask for the full research. */
function NoAppCard({ ask }: { ask: Extract<Ask, { type: "no_app" }> }) {
  return (
    <section className="ask-card ask-card-neutral">
      <div className="ask-top">
        <LetterTile name={ask.name} />
        <div>
          <h1 className="ask-title">{ask.name} is a website with no app to sign in to</h1>
          {ask.website && <p className="ask-sum ask-mono">{ask.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</p>}
        </div>
      </div>
      {ask.about && <p className="ask-about">{ask.about}</p>}
      <p className="ask-about">We found no app on it that people sign in to, so there is no OAuth app to register. If you know it has one, the full research checks properly.</p>
      <div className="ask-actions">
        <Link className="btn ask-btn" href={startHref(ask.typed, { exact: true })}>
          Research it anyway
        </Link>
      </div>
      <p className="ask-hint">The full research takes about 10 to 12 minutes.</p>
    </section>
  );
}

/** The refusal: a red box with an exclamation mark and the reason. */
function Refusal({ message }: { message: string }) {
  return (
    <p className="ask-error" role="alert">
      <span className="ask-error-icon">
        <ExclamationIcon />
      </span>
      <span>{message}</span>
    </p>
  );
}

const GoHome = () => (
  <p className="ask-home">
    <Link className="btn btn-light ask-btn" href="/">
      Go back to home
    </Link>
  </p>
);

/** A guide address that is refused (an adult website): the search box, the reason and the way home, as after a refused search. */
export function RefusedGuide({ message, library, known }: { message: string; library: LibraryEntry[]; known: [string, string][] }) {
  return (
    <>
      <SearchBox library={library} known={known} />
      <Refusal message={message} />
      <GoHome />
    </>
  );
}

export default function StartFlow({
  name,
  refresh,
  exact,
  library,
  known,
}: {
  name: string;
  refresh: boolean;
  exact: boolean;
  library: LibraryEntry[];
  known: [string, string][];
}) {
  const router = useRouter();
  const [answer, setAnswer] = useState<{ error: string; ask: Ask | null } | null>(name ? null : { error: "Type the name or website of an app.", ask: null });
  // One request per address, also when React runs the effect twice in development. Searching again from this page
  // opens it with another address, and that sends a new request.
  const sent = useRef<string | null>(null);

  useEffect(() => {
    const key = `${name}|${refresh}|${exact}`;
    if (!name || sent.current === key) return;
    sent.current = key;
    track("new_app_searched", { query: name, refresh, exact });
    setAnswer(null);
    void requestRun(name, { refresh, exact }).then((r) => {
      if (r.ok) router.replace(r.href);
      else setAnswer({ error: r.error, ask: r.ask ?? null });
    });
  }, [name, refresh, exact, router]);

  if (!answer) {
    return (
      <>
        <CheckingBox name={name} />
        <CheckingCard name={name} />
      </>
    );
  }
  return (
    <>
      <SearchBox key={name} library={library} known={known} initialInput={name} />
      {answer.ask?.type === "did_you_mean" ? (
        <DidYouMeanCard ask={answer.ask} library={library} />
      ) : answer.ask?.type === "need_link" ? (
        <NeedLinkCard ask={answer.ask} message={answer.error} />
      ) : answer.ask?.type === "no_app" ? (
        <NoAppCard ask={answer.ask} />
      ) : (
        <Refusal message={answer.error} />
      )}
      <GoHome />
    </>
  );
}
