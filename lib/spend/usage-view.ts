/**
 * Turns a run's recorded usage (lib/spend/usage.ts) into the receipt the run page shows: stages, then steps, then one
 * line per model. Batches of one step that ran side by side are added up into one step.
 */
import { STAGE_LABEL, STAGE_ORDER, type ModelUsage, type QueryUsage, type RunUsage, type UsageStage } from "./usage";

/** The usage route's answer (app/api/runs/[runId]/usage). */
export type UsageResponse = {
  runId: string;
  slug: string;
  provider: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  totalUsd: number;
  apiKeySource?: string | null;
  usage: RunUsage;
};

export type ReceiptModel = { name: string; tokens: string; cost: string };
export type ReceiptStep = { name: string; time: string; cost: string; models: ReceiptModel[]; unmeasured: boolean };
export type ReceiptStage = { key: UsageStage; name: string; time: string; cost: string; steps: ReceiptStep[] };
export type Receipt = {
  stages: ReceiptStage[];
  byModel: { name: string; cost: string }[];
  totalTime: string;
  totalCost: string;
  /** True when some steps ran side by side, so their times add up to more than the run's time. */
  overlap: boolean;
  unmeasured: boolean;
};

/** "claude-sonnet-5-5" to "Sonnet 5.5"; an id it does not know stays as it is. */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : id;
}

/** 34, 8.5k, 640k, 1.7M. */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** m:ss. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const usd = (n: number, digits = 3): string => (n === 0 ? "$0" : `$${n.toFixed(digits)}`);

/** The tokens of one model in one step, e.g. "640k cached · 56k new · 8.5k out" or "87k in · 5.7k out · 6 searches". */
export function tokenLine(m: ModelUsage): string {
  const parts: string[] = [];
  const cached = m.cacheReadTokens > 0 || m.cacheWriteTokens > 0;
  if (m.inputTokens >= 1000 || !cached) parts.push(`${tokens(m.inputTokens)} in`);
  if (m.cacheReadTokens > 0) parts.push(`${tokens(m.cacheReadTokens)} cached`);
  if (m.cacheWriteTokens > 0) parts.push(`${tokens(m.cacheWriteTokens)} new`);
  parts.push(`${tokens(m.outputTokens)} out`);
  if (m.webSearches > 0) parts.push(`${m.webSearches} ${m.webSearches === 1 ? "search" : "searches"}`);
  return parts.join(" · ");
}

const addModel = (into: Map<string, ModelUsage>, m: ModelUsage) => {
  const a = into.get(m.model);
  if (!a) into.set(m.model, { ...m });
  else {
    a.inputTokens += m.inputTokens;
    a.outputTokens += m.outputTokens;
    a.cacheReadTokens += m.cacheReadTokens;
    a.cacheWriteTokens += m.cacheWriteTokens;
    a.webSearches += m.webSearches;
    a.costUsd += m.costUsd;
  }
};

/** From the first start to the last end of a set of queries. */
const span = (qs: QueryUsage[]): number => {
  const start = Math.min(...qs.map((q) => Date.parse(q.startedAt)));
  const end = Math.max(...qs.map((q) => Date.parse(q.endedAt)));
  return Number.isFinite(start) && Number.isFinite(end) ? end - start : qs.reduce((t, q) => t + q.durationMs, 0);
};

/** Bigger model first (by cost), so the main model leads each step. */
const byCost = (a: ModelUsage, b: ModelUsage) => b.costUsd - a.costUsd;

export function buildReceipt(r: Pick<UsageResponse, "startedAt" | "finishedAt" | "usage">): Receipt {
  const qs = r.usage.queries;
  const totals = new Map<string, ModelUsage>();
  const stages: ReceiptStage[] = [];
  let overlap = false;
  for (const key of STAGE_ORDER) {
    const sq = qs.filter((q) => q.stage === key);
    if (!sq.length) continue;
    // Steps in the order they started; of steps that started together, the longest first.
    const first = (n: string) => Math.min(...sq.filter((q) => q.step === n).map((q) => Date.parse(q.startedAt)));
    const long = (n: string) => span(sq.filter((q) => q.step === n));
    const names = [...new Set(sq.map((q) => q.step))].sort((a, b) => Math.round((first(a) - first(b)) / 1000) || long(b) - long(a));
    const steps: ReceiptStep[] = names.map((name) => {
      const its = sq.filter((q) => q.step === name);
      const models = new Map<string, ModelUsage>();
      for (const q of its) for (const m of q.models) addModel(models, m);
      for (const m of models.values()) addModel(totals, m);
      const cost = its.reduce((t, q) => t + q.costUsd, 0);
      return {
        name,
        time: clock(span(its)),
        cost: usd(cost),
        unmeasured: its.some((q) => !q.measured),
        models: [...models.values()].sort(byCost).map((m) => ({ name: modelName(m.model), tokens: tokenLine(m), cost: usd(m.costUsd) })),
      };
    });
    const stageMs = span(sq);
    if (sq.reduce((t, q) => t + q.durationMs, 0) > stageMs + 1000) overlap = true;
    stages.push({ key, name: STAGE_LABEL[key], time: clock(stageMs), cost: usd(sq.reduce((t, q) => t + q.costUsd, 0)), steps });
  }
  const totalUsd = qs.reduce((t, q) => t + q.costUsd, 0);
  // The run's own clock when it has ended; else from the first query's start to the last one's end.
  const runMs = r.finishedAt ? Date.parse(r.finishedAt) - Date.parse(r.startedAt) : qs.length ? span(qs) : 0;
  // Steps that never reported their usage are counted at their limit and have no model: their own line, so the lines add up.
  const noResult = qs.filter((q) => !q.measured).reduce((t, q) => t + q.costUsd, 0);
  const byModel = [...totals.values()].sort(byCost).map((m) => ({ name: modelName(m.model), cost: usd(m.costUsd) }));
  if (noResult > 0) byModel.push({ name: "Steps with no result", cost: usd(noResult) });
  return {
    stages,
    byModel,
    totalTime: clock(runMs),
    totalCost: usd(totalUsd, 2),
    overlap,
    unmeasured: qs.some((q) => !q.measured),
  };
}
