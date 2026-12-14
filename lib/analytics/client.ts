/**
 * Custom events from the browser. Safe to call from any client component: it never throws and never loads anything.
 *
 * components/Analytics.tsx decides once per page load whether analytics is on. Until it has decided, events wait in a
 * short queue (a component's effect can run before the provider's). When analytics is off the queue is dropped and
 * every later call does nothing.
 */
import type { PostHog } from "posthog-js";

type Props = Record<string, string | number | boolean | null | undefined>;

let state: "pending" | "on" | "off" = "pending";
let client: PostHog | null = null;
let queue: [string, Props][] = [];
const QUEUE_MAX = 50;

/** Send a custom event. Plain snake_case names, e.g. "guide_opened". */
export function track(event: string, props: Props = {}): void {
  try {
    if (state === "off") return;
    if (state === "on" && client) {
      client.capture(event, props);
      return;
    }
    if (queue.length < QUEUE_MAX) queue.push([event, props]);
  } catch {
    /* analytics must never break the page */
  }
}

/** Called by the provider when PostHog has started. Sends what waited. */
export function analyticsStarted(instance: PostHog): void {
  client = instance;
  state = "on";
  const waiting = queue;
  queue = [];
  for (const [event, props] of waiting) track(event, props);
}

/** Called by the provider when there is no key, or PostHog could not start. */
export function analyticsOff(): void {
  state = "off";
  client = null;
  queue = [];
}
