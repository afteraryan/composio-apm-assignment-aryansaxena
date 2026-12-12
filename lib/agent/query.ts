/**
 * The one place that iterates an SDK query(). It does four things for every query of a run:
 *  1. gives it a budget: its own upper bound, cut down to what the run still has (see RunMeter.grant);
 *  2. checks which login pays (the init message's apiKeySource) and, on the server, refuses anything but the API key;
 *  3. adds its estimated cost to the run's meter when it ends, also when it fails or is aborted;
 *  4. keeps what it used on the meter: its step, its times, and the tokens and cost of every model the SDK reports.
 * Outside a run (scripts) there is no meter and the query runs as before.
 */
import { query, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { isDeployed } from "../spend/config";
import { AuthSourceError, currentMeter, type Part } from "../spend/meter";
import type { ModelUsage, UsageStage } from "../spend/usage";

export type QueryFn = (args: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

/** Warn once per process (so also in the scripts) when a key on this machine would bill the API credit. */
let warnedAboutKey = false;
/** For tests. */
export const resetKeyWarning = (): void => {
  warnedAboutKey = false;
};
function warnAboutApiKey(): void {
  if (warnedAboutKey || isDeployed() || !process.env.ANTHROPIC_API_KEY) return;
  warnedAboutKey = true;
  console.warn(
    "\n!!! WARNING: ANTHROPIC_API_KEY is set on this machine. This run is billing the API credit, NOT your Claude subscription. Unset the key (also in .env.local and your shell profile) unless that is what you want. !!!\n",
  );
}

/** The stage a query's usage is shown under when its caller names none. */
export function stageOfPart(part: Part): UsageStage {
  if (part === "search") return "research";
  if (part === "write") return "writing";
  if (part === "check" || part === "correct") return "checking";
  return "walkthrough";
}

/** The result message's modelUsage as a list, one entry per model. A missing number counts as zero. */
export function modelUsageList(modelUsage: unknown): ModelUsage[] {
  if (!modelUsage || typeof modelUsage !== "object") return [];
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return Object.entries(modelUsage as Record<string, Record<string, unknown> | null>).map(([model, u]) => ({
    model,
    inputTokens: n(u?.inputTokens),
    outputTokens: n(u?.outputTokens),
    cacheReadTokens: n(u?.cacheReadInputTokens),
    cacheWriteTokens: n(u?.cacheCreationInputTokens),
    webSearches: n(u?.webSearchRequests),
    costUsd: n(u?.costUSD),
  }));
}

export async function* trackedQuery(
  args: {
    prompt: string;
    options: Options;
    part: Part;
    /** The step's plain name, kept with its usage (for example "Writer" or "Second check"). */
    step: string;
    /** The stage its usage is shown under. By default it follows `part`. */
    stage?: UsageStage;
    /** Below 1 for queries that run side by side, so together they plan on no more than the run has left. */
    share?: number;
    /** Ceiling for this kind of query while a run cap is in force (the searchers). */
    maxUsd?: number;
    /** Held back for the checks while a run cap is in force (the writer). */
    keepUsd?: number;
  },
  run: QueryFn = query as unknown as QueryFn,
): AsyncGenerator<SDKMessage> {
  warnAboutApiKey();
  const startedAt = new Date();
  const meter = currentMeter();
  const upper = args.options.maxBudgetUsd ?? Infinity;
  const budget = meter ? meter.grant(upper, { share: args.share, maxUsd: args.maxUsd, keepUsd: args.keepUsd }) : upper;
  const options = Number.isFinite(budget) ? { ...args.options, maxBudgetUsd: budget } : args.options;
  let started = false;
  let measured = false;
  let refused = false;
  let sawInit = false;
  const stage = args.stage ?? stageOfPart(args.part);
  const keep = (costUsd: number, isMeasured: boolean, models: ModelUsage[]) => {
    const end = new Date();
    meter?.addQuery({
      step: args.step,
      stage,
      startedAt: startedAt.toISOString(),
      endedAt: end.toISOString(),
      durationMs: end.getTime() - startedAt.getTime(),
      costUsd: Number.isFinite(costUsd) && costUsd > 0 ? costUsd : 0,
      measured: isMeasured,
      models,
    });
  };
  // The server accepts only the API key. A query that was refused for its login costs nothing and is recorded as zero.
  const refuse = (): never => {
    refused = true;
    args.options.abortController?.abort();
    throw (meter ? (meter.fatal ??= new AuthSourceError()) : new AuthSourceError());
  };
  try {
    for await (const m of run({ prompt: args.prompt, options })) {
      started = true;
      if (m.type === "system" && (m as { subtype?: string }).subtype === "init") {
        sawInit = true;
        const source = (m as { apiKeySource?: string }).apiKeySource ?? null;
        meter?.noteAuth(source, isDeployed());
        if (isDeployed() && source !== "ANTHROPIC_API_KEY") refuse();
      } else if (isDeployed() && !sawInit && (m.type === "assistant" || m.type === "result")) {
        // No init message came first, so the login is unknown. On the server that counts as a refusal.
        refuse();
      }
      if (m.type === "result") {
        measured = true;
        meter?.record(args.part, m.total_cost_usd ?? 0);
        keep(m.total_cost_usd ?? 0, true, modelUsageList((m as { modelUsage?: unknown }).modelUsage));
      }
      yield m;
    }
  } finally {
    // No result message: the real cost is unknown, so the query is charged at its budget (the most it may spend, plus
    // at most one response). A query that never produced a message never started and costs nothing, and neither does one
    // that was refused for its login.
    // Its usage is kept without tokens, at the same cost. A query refused for its login is not kept.
    if (meter && started && !measured && !refused) {
      if (Number.isFinite(budget)) meter.record(args.part, budget, false);
      keep(Number.isFinite(budget) ? budget : 0, false, []);
    }
  }
}
