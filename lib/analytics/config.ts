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
