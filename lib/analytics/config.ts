/**
 * PostHog settings, read on the server at request time (never at build time, never with NEXT_PUBLIC_).
 * Analytics is optional: with no POSTHOG_KEY every function here says "off", and nothing is loaded or sent.
 *
 * POSTHOG_KEY   the project key (phc_...). Unset or empty: analytics is off.
 * POSTHOG_HOST  the PostHog ingestion host, e.g. https://us.i.posthog.com or https://eu.i.posthog.com. Default: US.
 */

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export type AnalyticsHosts = {
  /** Where events are sent, e.g. https://us.i.posthog.com. */
  api: string;
  /** Where PostHog serves its extra scripts, e.g. https://us-assets.i.posthog.com. */
  assets: string;
  /** The PostHog app, for links PostHog builds, e.g. https://us.posthog.com. */
  ui: string;
};

export type AnalyticsConfig = { key: string } & AnalyticsHosts;

/** The hosts for an ingestion host. US and EU cloud have a separate assets host; any other host serves both itself. */
export function hostsFor(host: string): AnalyticsHosts {
  const api = host.trim().replace(/\/+$/, "");
  const cloud = /^https:\/\/(us|eu)\.i\.posthog\.com$/i.exec(api);
  if (cloud) {
    const region = cloud[1].toLowerCase();
    return { api, assets: `https://${region}-assets.i.posthog.com`, ui: `https://${region}.posthog.com` };
  }
  return { api, assets: api, ui: api };
}

/** The settings in force, or null when analytics is off. A host that is not an https address turns it off too. */
export function analyticsConfig(env: Record<string, string | undefined> = process.env): AnalyticsConfig | null {
  const key = (env.POSTHOG_KEY ?? "").trim();
  if (!key) return null;
  const host = (env.POSTHOG_HOST ?? "").trim() || DEFAULT_POSTHOG_HOST;
  let url: URL;
  try {
    url = new URL(host);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  return { key, ...hostsFor(url.origin) };
}

/**
 * PostHog's remote config tells the browser to send events to /i/v0/e/, an address pattern that content blockers
 * block even on this site's own domain. Events then fail for every visitor with a blocker. /e/ is PostHog's older event
 * address, still accepted, and not on the block lists, so the config is changed to keep events there. Anything that
 * cannot be read is passed on unchanged.
 */
export function keepEventsOnLegacyEndpoint(body: string): string {
  try {
    const config = JSON.parse(body);
    if (config?.analytics?.endpoint === "/i/v0/e/") {
      config.analytics.endpoint = "/e/";
      return JSON.stringify(config);
    }
  } catch {
    /* not JSON: pass it on as it came */
  }
  return body;
}

/** The event property that marks our own browsers (set with ?internal=1), filtered out in PostHog. */
export const INTERNAL_PROPERTY = "internal_user";

/** ?internal=1 marks this browser as internal, ?internal=0 removes the mark, anything else leaves it as it is. */
export function internalMarkFrom(search: string): boolean | null {
  const v = new URLSearchParams(search).get("internal");
  if (v === "1") return true;
  if (v === "0") return false;
  return null;
}
