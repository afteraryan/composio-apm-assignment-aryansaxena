/**
 * Start research for a typed app name, the one way every button in the app does it: POST /api/guides/generate, then
 * open the guide's page: the saved guide (when the API already has one), or the new run with its sidebar open. Shared by the home search box and the
 * "Research <name>" button of the not-found card, so both show the same limit and error messages.
 */
export type StartResult = { ok: true; href: string } | { ok: false; error: string };

export async function requestRun(input: string, opts: { refresh?: boolean } = {}): Promise<StartResult> {
  try {
    const res = await fetch("/api/guides/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts.refresh ? { input, refresh: true } : { input }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error ?? "Something went wrong. Try again." };
    // One page per guide: a new or attached run opens it with the run sidebar open (?run=), a saved guide without.
    return { ok: true, href: body.mode === "cached" ? `/guides/${body.slug}` : `/guides/${body.slug}?run=${encodeURIComponent(body.runId)}` };
  } catch {
    return { ok: false, error: "Could not reach the server. Check that it is running and try again." };
  }
}

/** The "Finding <name>" page, which makes the request above and then opens the guide or the run (app/start/page.tsx). */
export function startHref(input: string, opts: { refresh?: boolean } = {}): string {
  return `/start?q=${encodeURIComponent(input.trim())}${opts.refresh ? "&refresh=1" : ""}`;
}
