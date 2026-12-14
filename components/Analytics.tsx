"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { PostHog } from "posthog-js";
import { analyticsOff, analyticsStarted } from "@/lib/analytics/client";
import { INTERNAL_PROPERTY, internalMarkFrom } from "@/lib/analytics/config";

/** Pages that are never recorded. */
const noRecording = (path: string | null) => !!path && (path === "/admin" || path.startsWith("/admin/"));

/**
 * Starts PostHog in the browser when the server passed a key (app/layout.tsx reads POSTHOG_KEY at request time).
 * Without a key it only marks analytics as off: posthog-js is not even downloaded, and no request is made.
 *
 * Privacy choices: no cookies. PostHog keeps a random visitor id in localStorage (persistence "localStorage"), so one
 * browser counts as one visitor across reloads and days. With nothing stored, every page load counted as a new visitor;
 * PostHog's cookieless mode would fix that too, but it turns off session replay. No person profiles for anonymous
 * visitors, no surveys, no feature flag request. Events go to /ingest on this site (app/ingest/[...path]/route.ts),
 * which passes the visitor's address to PostHog for the country and city only; PostHog then discards it.
 *
 * Session replay is on, if the PostHog project turns it on: every input is masked, elements with the class "ph-mask"
 * have their text masked, elements with "ph-no-capture" are left out (the live walkthrough browser), no network headers
 * or bodies and no console output are recorded, and /admin pages are never recorded.
 * Replay settings come from PostHog's remote config (a GET of /array/<key>/config through /ingest); flags stay off.
 */
export default function Analytics({ postHogKey, uiHost }: { postHogKey: string | null; uiHost: string | null }) {
  const pathname = usePathname();
  const client = useRef<PostHog | null>(null);
  // The page shown now, for the moment PostHog starts (it loads after the first render).
  const currentPath = useRef(pathname);
  currentPath.current = pathname;

  useEffect(() => {
    if (!postHogKey) {
      analyticsOff();
      return;
    }
    let cancelled = false;
    // The recorder, web vitals and dead-click code are bundled into this site's own scripts, as PostHog recommends.
    // posthog-js would otherwise download them as separate files (posthog-recorder.js and others), which content
    // blockers stop by file name even through /ingest. Each import registers itself on window for posthog-js to find.
    Promise.all([
      import("posthog-js"),
      import("posthog-js/dist/posthog-recorder"),
      import("posthog-js/dist/web-vitals-with-attribution"),
      import("posthog-js/dist/dead-clicks-autocapture"),
    ])
      .then(([{ default: posthog }]) => {
        if (cancelled) return;
        const internalNow = internalMarkFrom(window.location.search);
        posthog.init(postHogKey, {
          // The page that sets the internal mark is sent while PostHog starts, before register() below can run.
          before_send: (event) => {
            if (event && internalNow === true) event.properties = { ...event.properties, [INTERNAL_PROPERTY]: true };
            return event;
          },
          api_host: "/ingest",
          ui_host: uiHost ?? undefined,
          persistence: "localStorage",
          person_profiles: "identified_only",
          // Page views on every client-side route change in the App Router, through the History API.
          capture_pageview: "history_change",
          capture_pageleave: true,
          capture_exceptions: true,
          disable_session_recording: noRecording(currentPath.current),
          session_recording: {
            maskAllInputs: true,
            maskTextClass: "ph-mask",
            blockClass: "ph-no-capture",
            recordHeaders: false,
            recordBody: false,
            captureCanvas: { recordCanvas: false },
          },
          enable_recording_console_log: false,
          disable_surveys: true,
          disable_product_tours: true,
          disable_conversations: true,
          disable_web_experiments: true,
          // No /flags request: this site uses no feature flags. Remote config still loads, because replay needs it.
          advanced_disable_feature_flags: true,
          advanced_disable_feature_flags_on_first_load: true,
        });
        // Our own browsers: opening the site once with ?internal=1 marks this browser as internal for good (the mark
        // is saved with the visitor id in localStorage and sent with every event); ?internal=0 removes it. PostHog's
        // "Filter out internal and test users" setting then leaves these visits out of every chart.
        const internal = internalNow;
        if (internal === true) posthog.register({ [INTERNAL_PROPERTY]: true });
        if (internal === false) posthog.unregister(INTERNAL_PROPERTY);
        client.current = posthog;
        analyticsStarted(posthog);
      })
      .catch(() => analyticsOff());
    return () => {
      cancelled = true;
    };
  }, [postHogKey, uiHost]);

  // Stop recording on /admin pages and start again when the visitor leaves them (client-side navigation).
  useEffect(() => {
    const ph = client.current;
    if (!ph) return;
    try {
      if (noRecording(pathname)) {
        if (!ph.config.disable_session_recording) ph.stopSessionRecording();
      } else if (ph.config.disable_session_recording) {
        ph.startSessionRecording();
      }
    } catch {
      /* analytics must never break the page */
    }
  }, [pathname]);

  return null;
}
