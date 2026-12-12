/**
 * The per-run meter. Every Claude query of one run reports its estimated cost here, so the run has one total
 * (including failed queries and the small checks), one cap and one record of which login paid.
 * The meter travels with the run through AsyncLocalStorage, so the places that call the SDK need no extra argument.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { QueryUsage } from "./usage";

export type Part = "search" | "write" | "check" | "correct" | "other";

/** Thrown when the run has no budget left for another query. The run stops with this message. */
export class BudgetExceededError extends Error {
  constructor(message = "This guide reached the spending limit for one guide, so the run was stopped.") {
    super(message);
    this.name = "BudgetExceededError";
  }
}

/** Thrown when a query would run on a login that is not the server's API key. */
export class AuthSourceError extends Error {
  constructor(message = "Live research is not configured on this server.") {
    super(message);
    this.name = "AuthSourceError";
  }
}

/** Set on the meter of a run that ran past the whole-run time limit. */
export class RunTimeoutError extends Error {
  constructor(message = "The run took too long and was stopped.") {
    super(message);
    this.name = "RunTimeoutError";
  }
}

/** Below this a new query is refused instead of started with a budget too small to do anything. */
export const MIN_GRANT_USD = 0.02;
/** The writer is held back by the checks reserve only when that leaves it at least this much. */
export const MIN_WRITER_USD = 0.3;

export class RunMeter {
  spentUsd = 0;
  queriesStarted = 0;
  /** Queries that ended without a result message, so their cost is unknown and was charged at their budget. */
  unmeasured = 0;
  readonly parts: Record<Part, number> = { search: 0, write: 0, check: 0, correct: 0, other: 0 };
  /** What each query of the run used, in the order they ended (see lib/spend/usage.ts). */
  readonly queries: QueryUsage[] = [];
  apiKeySource: string | null = null;
  /** Set when a query was refused for budget or login. Agents swallow errors, so the run checks this at each stage. */
  fatal: Error | null = null;
  /** True once the run was given up on (time limit). No new query starts, and the run must not save a guide. */
  abandoned = false;
  private logged = false;

  constructor(
    readonly capUsd: number,
    readonly label = "run",
  ) {}

  /** False locally when no run cap is set: the agents then keep their own budgets. */
  get capped(): boolean {
    return Number.isFinite(this.capUsd);
  }

  remaining(): number {
    return Math.max(0, this.capUsd - this.spentUsd);
  }

  /**
   * The budget for a query that is about to start: its own upper bound, cut down to what the run still has.
   * While a cap is in force:
   *  - `maxUsd` is a ceiling for this kind of query (the searchers);
   *  - `keepUsd` is held back for the checks that come later (the writer). When that would leave less than
   *    MIN_WRITER_USD, the query gets what remains instead and the checks may be skipped;
   *  - `share` is below 1 for queries that run side by side (the batches of a check), so together they cannot plan to
   *    spend more than the run has left.
   * Throws when too little remains.
   */
  grant(upperUsd: number, o: { share?: number; maxUsd?: number; keepUsd?: number } = {}): number {
    if (this.abandoned && this.fatal) throw this.fatal;
    let g = upperUsd;
    if (this.capped) {
      const remaining = this.remaining();
      if (o.maxUsd !== undefined) g = Math.min(g, o.maxUsd);
      let room = remaining;
      if (o.keepUsd) room = remaining - o.keepUsd >= MIN_WRITER_USD ? remaining - o.keepUsd : remaining;
      g = Math.min(g, room * (o.share ?? 1));
    }
    if (g < MIN_GRANT_USD) throw (this.fatal ??= new BudgetExceededError());
    this.queriesStarted++;
    return Math.round(g * 10000) / 10000;
  }

  /** Give up on the run: from now on no query starts and assertOk throws `err`. Queries already running are not cancelled. */
  abandon(err: Error): void {
    this.abandoned = true;
    this.fatal = err;
  }

  /** Throws the run-ending error if one was recorded. */
  assertOk(): void {
    if (this.fatal) throw this.fatal;
  }

  record(part: Part, costUsd: number, measured = true): void {
    const c = Number.isFinite(costUsd) && costUsd > 0 ? costUsd : 0;
    this.spentUsd += c;
    this.parts[part] += c;
    if (!measured) this.unmeasured++;
  }

  /** Keep what one query used: its step, its times and its tokens per model. */
  addQuery(q: QueryUsage): void {
    this.queries.push(q);
  }

  /** Called with the init message's apiKeySource. Logs once per run which login is paying. */
  noteAuth(source: string | null, deployed: boolean): void {
    if (source !== null) this.apiKeySource = source;
    if (this.logged) return;
    this.logged = true;
    if (deployed) return;
    if (source === "ANTHROPIC_API_KEY" || process.env.ANTHROPIC_API_KEY) {
      console.warn(
        "\n!!! WARNING: ANTHROPIC_API_KEY is set on this machine. This run bills the API credit, NOT your Claude subscription. Unset the key (also in .env.local and your shell profile) unless that is what you want. !!!\n",
      );
    } else {
      console.log(`[auth] ${this.label}: using the Claude login on this machine (apiKeySource: ${source ?? "unknown"}).`);
    }
  }

  breakdown(): Record<Part, number> {
    const r = (n: number) => Math.round(n * 10000) / 10000;
    return { search: r(this.parts.search), write: r(this.parts.write), check: r(this.parts.check), correct: r(this.parts.correct), other: r(this.parts.other) };
  }
}

// On globalThis so that Next.js route bundles and hot reloads share one store.
const g = globalThis as unknown as { __guideMeterStore?: AsyncLocalStorage<RunMeter> };
const store = (g.__guideMeterStore ??= new AsyncLocalStorage<RunMeter>());

export const currentMeter = (): RunMeter | undefined => store.getStore();
export const withMeter = <T>(meter: RunMeter, fn: () => Promise<T>): Promise<T> => store.run(meter, fn);
