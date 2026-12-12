"use client";
/**
 * The page "Research" opens at once: it shows that the app is being looked up, asks the server to start the run
 * (which first works out what the app is, 5 to 15 seconds), then replaces itself with the run page or the saved guide.
 * Same request and messages as before (lib/ui/start-run.ts); only the waiting now happens here, not on the button.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { requestRun } from "@/lib/ui/start-run";

function Starting() {
  const router = useRouter();
  const params = useSearchParams();
  const name = (params.get("q") ?? "").trim();
  const refresh = params.get("refresh") === "1";
  const [error, setError] = useState<string | null>(name ? null : "No app name was given.");
  // One request per visit, also when React runs the effect twice in development.
  const sent = useRef(false);

  useEffect(() => {
    if (!name || sent.current) return;
    sent.current = true;
    void requestRun(name, refresh ? { refresh: true } : {}).then((r) => (r.ok ? router.replace(r.href) : setError(r.error)));
  }, [name, refresh, router]);

  return (
    <main className="wrap start-page" aria-live="polite">
      {error ? (
        <>
          <h1 className="start-title">Could not start the research</h1>
          <p className="start-text">{error}</p>
          <Link className="btn btn-small" href="/">
            Back to the search
          </Link>
        </>
      ) : (
        <>
          <h1 className="start-title">
            Finding {name}
            <span className="start-dots" aria-hidden="true" />
          </h1>
          <p className="start-text muted">Checking what this app is and whether a guide exists. This takes a few seconds, then the research page opens.</p>
        </>
      )}
    </main>
  );
}

export default function StartPage() {
  return (
    <Suspense fallback={null}>
      <Starting />
    </Suspense>
  );
}
