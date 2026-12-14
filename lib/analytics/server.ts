/**
 * Server events to PostHog: one when a guide run finishes or fails, and one $ai_generation event for each model a run's
 * queries used (PostHog's AI observability). Without POSTHOG_KEY every function here returns at once and loads nothing.
 *
 * Never awaited by a run and never throws: events are queued in memory and sent in the background.
 * Events carry no visitor data. They all use one fixed anonymous id and create no person profile.
 */
import type { PostHog } from "posthog-node";
import { analyticsConfig } from "./config";
// logs.ts also imports this file; the cycle is safe because scrubLog is only called inside functions.
import { scrubLog } from "./logs";
import type { RunUsage } from "../spend/usage";

/** The one distinct id every server event uses. Not a person. */
export const SERVER_DISTINCT_ID = "oauth-guides-server";

let client: Promise<PostHog | null> | null = null;

/** The one posthog-node client of this process, or null when analytics is off. Also used by lib/analytics/logs.ts. */
export function getClient(): Promise<PostHog | null> {
  const cfg = analyticsConfig();
  if (!cfg) return Promise.resolve(null);
  client ??= import("posthog-node")
    .then(
      ({ PostHog }) =>
        new PostHog(cfg.key, {
          host: cfg.api,
          flushAt: 20,
          flushInterval: 5000,
          // PostHog Logs (OTLP to <host>/i/v1/logs with the same project key). Batched and sent in the background.
          logs: { serviceName: "oauth-guides", environment: process.env.GUIDE_DEPLOYED === "1" ? "production" : "local", flushIntervalMs: 5000 },
        }),
    )
    .catch((e) => {
      console.warn("[analytics] posthog-node could not start", e);
      return null;
    });
  return client;
}

type Props = Record<string, unknown>;

function send(events: { event: string; properties: Props }[]): void {
  if (!analyticsConfig() || events.length === 0) return;
  void getClient()
    .then(async (ph) => {
      if (!ph) return;
      for (const e of events) {
        ph.capture({ distinctId: SERVER_DISTINCT_ID, event: e.event, properties: { ...e.properties, $process_person_profile: false } });
      }
      await ph.flush();
    })
    .catch((e) => console.warn("[analytics] could not send server events", e));
}

export type RunAnalytics = {
  ok: boolean;
  /** The provider's name, e.g. "Slack". */
  app: string;
  appSlug: string;
  runId: string;
  /** Estimated by the Agent SDK from its price table, not the bill. */
  estimatedCostUsd: number;
  durationMs: number;
  /** How the run ended, e.g. "done", "incomplete", "failed", "stopped_by_run_cap". */
  outcome: string;
  guideStatus?: string;
  error?: string;
  admin?: boolean;
  usage?: RunUsage;
};

/** The guide_run_finished or guide_run_failed event, plus the run's $ai_generation events. */
export function trackRunEnded(r: RunAnalytics): void {
  try {
    if (!analyticsConfig()) return;
    const events: { event: string; properties: Props }[] = [
      {
        event: r.ok ? "guide_run_finished" : "guide_run_failed",
        properties: {
          app: r.app,
          app_slug: r.appSlug,
          run_id: r.runId,
          estimated_cost_usd: Math.round(r.estimatedCostUsd * 10000) / 10000,
          duration_ms: r.durationMs,
          outcome: r.outcome,
          guide_status: r.guideStatus,
          error: r.error ? scrubLog(r.error).slice(0, 300) : undefined,
          admin: r.admin === true,
        },
      },
    ];
    for (const g of aiGenerations(r)) events.push({ event: "$ai_generation", properties: g });
    send(events);
  } catch (e) {
    console.warn("[analytics] could not build run events", e);
  }
}

/**
 * One $ai_generation per query and model, all in one trace (the run). A query here is a whole Agent SDK agent loop
 * (many model turns), so each event is that loop's total for one model, not a single API call.
 * Properties as PostHog documents them: https://posthog.com/docs/llm-analytics/manual-capture
 */
export function aiGenerations(r: Pick<RunAnalytics, "runId" | "app" | "appSlug" | "usage" | "ok">): Props[] {
  const out: Props[] = [];
  for (const q of r.usage?.queries ?? []) {
    for (const m of q.models) {
      out.push({
        $ai_trace_id: r.runId,
        $ai_span_name: q.step,
        $ai_model: m.model,
        $ai_provider: "anthropic",
        $ai_input_tokens: m.inputTokens,
        $ai_output_tokens: m.outputTokens,
        $ai_cache_read_input_tokens: m.cacheReadTokens,
        $ai_cache_creation_input_tokens: m.cacheWriteTokens,
        $ai_total_cost_usd: m.costUsd,
        $ai_latency: q.durationMs / 1000,
        $ai_is_error: false,
        stage: q.stage,
        web_searches: m.webSearches,
        app: r.app,
        app_slug: r.appSlug,
        run_id: r.runId,
        run_ok: r.ok,
        query_started_at: q.startedAt,
      });
    }
  }
  return out;
}
