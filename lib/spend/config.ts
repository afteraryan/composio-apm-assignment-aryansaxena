/**
 * Settings for the spending limits, read from the environment each time they are needed (so tests can change them).
 * The limits that protect the server only apply when GUIDE_DEPLOYED=1. The spend record is written either way.
 */
const num = (v: string | undefined, d: number): number => {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

/** Unset, empty, 0, off or anything that is not a positive number means no limit (Infinity). */
export function visitorNewGuidesLimit(v: string | undefined): number {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : Infinity;
}

const positive = (v: string | undefined, d: number): number => {
  const n = num(v, d);
  return n > 0 ? n : d;
};

export const isDeployed = (): boolean => process.env.GUIDE_DEPLOYED === "1";

export type SpendConfig = {
  /** No new run once settled spend + open reserves + this run's reserve would pass this. */
  capUsd: number;
  /** Amount held for a run from its start until it ends. */
  runReserveUsd: number;
  /** Alert when the total first passes each of these. */
  alertUsd: number[];
  /**
   * One run may not spend more than this across all of its queries. On the server the default is $3.50. Locally there is
   * no run cap (Infinity) unless RUN_MAX_USD is set, so local runs keep their old per-agent budgets.
   */
  runMaxUsd: number;
  /** While a run cap is in force, each searcher gets at most this (past real searchers cost $0.09 to $0.50). */
  searcherMaxUsd: number;
  /** Kept back from the writer for the checks, while a run cap is in force. */
  checksReserveUsd: number;
  /** New guides one visitor may start per UTC day. Infinity means no limit (the default). */
  visitorNewGuidesPerDay: number;
  /** Runs that may wait for a free slot. A request that finds the queue this long is refused. */
  runQueueMax: number;
  /** A run that has been executing this many minutes is stopped (the queue then moves on). */
  runMaxMinutes: number;
  /** Paid name checks and new runs one visitor may make per UTC day (each new run counts one, unless its name check was just counted). */
  visitorSearchesPerDay: number;
  /** New guides added to the server balance each UTC day. Starting a new guide takes one. Admin runs are exempt. */
  dailyNewGuides: number;
  /** The balance of new guides never goes above this. Never lower than dailyNewGuides. */
  newGuidesBalanceMax: number;
  /** Triage calls in flight at once across the server. */
  triageMaxConcurrent: number;
};

export function spendConfig(): SpendConfig {
  const alerts = (process.env.SPEND_ALERT_USD ?? "25,50")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  const dailyNewGuides = num(process.env.DAILY_NEW_GUIDES, 15);
  return {
    capUsd: num(process.env.SPEND_CAP_USD, 60),
    runReserveUsd: num(process.env.SPEND_RUN_RESERVE_USD, 3.5),
    alertUsd: alerts,
    runMaxUsd: num(process.env.RUN_MAX_USD, isDeployed() ? 3.5 : Infinity),
    searcherMaxUsd: num(process.env.SEARCHER_MAX_USD, 0.75),
    checksReserveUsd: num(process.env.CHECKS_RESERVE_USD, 0.8),
    visitorNewGuidesPerDay: visitorNewGuidesLimit(process.env.VISITOR_NEW_GUIDES_PER_DAY),
    runQueueMax: num(process.env.RUN_QUEUE_MAX, 10),
    runMaxMinutes: positive(process.env.RUN_MAX_MINUTES, 25),
    visitorSearchesPerDay: num(process.env.VISITOR_SEARCHES_PER_DAY, 20),
    dailyNewGuides,
    newGuidesBalanceMax: Math.max(num(process.env.NEW_GUIDES_BALANCE_MAX, 40), dailyNewGuides),
    triageMaxConcurrent: num(process.env.TRIAGE_MAX_CONCURRENT, 2),
  };
}

export const dataDir = (): string => process.env.GUIDES_DATA_DIR ?? `${process.cwd()}/data`;

export const MSG = {
  capReached: "Live research has reached its spending limit for now. The guides in the library still work.",
  hiddenGuide: "This guide is not available.",
  notConfigured: "Live research is not configured on this server.",
  visitorSearchLimit: (n: number) => `You have searched for ${n} new apps today, which is the limit for this demo. Guides that already exist still open.`,
  dailyLimit: "This demo has reached its limit of new guides for today. The guides in the library still work. Try again tomorrow.",
  tookTooLong: "The run took too long and was stopped.",
  queueFull: "Many guides are waiting to be written right now. Try again in a few minutes.",
  triageBusy: "The server is busy checking other searches. Try again in a moment.",
  researchUnavailable: "Live research is not available right now. The guides in the library still work.",
  visitorLimit: (n: number) => `You have started ${n} new guides today, which is the limit for this demo. Guides that already exist still open.`,
};
