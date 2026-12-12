/**
 * The spend record: one JSON file, spend/ledger.json under the data directory.
 *
 * How it works
 *  - Reserve then settle. A run reserves SPEND_RUN_RESERVE_USD when it starts. The run is refused when settled spend +
 *    open reserves + this reserve would pass SPEND_CAP_USD. When the run ends the reserve is replaced by the run's
 *    real estimated cost (success, failure or exception alike).
 *  - Triage and other small calls are added as their own entries, with no reserve.
 *  - Alerts: the first time the total passes each threshold in a period, and the first time the cap stops a run.
 *    What was already sent is stored in the file, so a restart does not send it again.
 *  - Bounded: full entries for the last MAX_ENTRIES; older ones are folded into `older` (count and dollars).
 *
 * Concurrency assumption: the app is ONE process on ONE disk (one Railway container). Every change therefore goes through
 * an in-memory promise queue inside this process, and the file is replaced atomically (write a temp file, then rename).
 * Two processes sharing the file would break this; the README states that the app cannot be scaled to several instances.
 *
 * Crash recovery: a run cannot survive a restart. Open reserves that belong to an earlier process (another bootId) are
 * settled the first time the file is touched, at the FULL RESERVE amount (at zero for a run that was still waiting in the queue). We could use the cost recorded so far, but
 * queries that were in flight when the process died never reported theirs, so the recorded figure is a lower bound.
 * Settling at the reserve errs on the side of counting too much, and the owner can reset the period.
 *
 * All dollar figures are estimates: the Agent SDK computes them from a built-in price table. They are not the bill.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { dataDir, spendConfig, isDeployed, type SpendConfig } from "./config";
import { sendNtfy, type Notifier } from "./notify";
import { getVisitors } from "./visitor";
import type { Part } from "./meter";

export type EntryKind = "run" | "triage" | "other";
export type Entry = {
  at: string;
  kind: EntryKind;
  slug: string | null;
  runId: string | null;
  /** Estimated, not billed. */
  costUsd: number;
  parts: Partial<Record<Part, number>> | null;
  /** done, failed, stopped_by_run_cap, interrupted (a restart ended it), triage_ok, triage_rejected ... */
  outcome: string;
  apiKeySource: string | null;
  /** Hashed visitor id (changes every day). Never the address itself. */
  visitor: string | null;
  durationMs: number | null;
  /** Number of queries that ended without a cost report and were charged at their budget. */
  unmeasuredQueries?: number;
};
/** What a run took from the visitors store when it was accepted: a server balance slot, and the visitor's own slot when `counted`. */
export type HeldSlot = { id: string; counted: boolean };
export type OpenReserve = {
  runId: string;
  slug: string;
  visitor: string | null;
  reservedUsd: number;
  startedAt: string;
  bootId: string;
  /** True while the run waits in the queue and has not started. */
  queued?: boolean;
  /** The slots the run holds. Given back when a restart settles a reserve that never started. */
  slot?: HeldSlot;
};
export type LedgerState = {
  version: 1;
  periodStart: string;
  /** Settled estimated spend in this period, including entries that were folded into `older`. */
  totalUsd: number;
  runCount: number;
  older: { count: number; usd: number };
  entries: Entry[];
  open: Record<string, OpenReserve>;
  alertsSent: number[];
  capAlertSent: boolean;
};

export const MAX_ENTRIES = 300;
const round = (n: number) => Math.round(n * 10000) / 10000;
const money = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

const fresh = (now: string): LedgerState => ({ version: 1, periodStart: now, totalUsd: 0, runCount: 0, older: { count: 0, usd: 0 }, entries: [], open: {}, alertsSent: [], capAlertSent: false });

export type LedgerOptions = {
  dir?: string;
  notify?: Notifier;
  now?: () => Date;
  bootId?: string;
  config?: () => SpendConfig;
  /** Whether the cap refuses runs. Default: only on the server. */
  enforce?: () => boolean;
  /** Gives back the slots of a reserve that was still waiting when the server restarted. Called once per such reserve. */
  giveBackSlot?: (slot: HeldSlot) => Promise<void>;
};

export type Snapshot = LedgerState & { openReserveUsd: number; activeRuns: number; runsToday: number; capUsd: number; alertUsd: number[]; enforcing: boolean };

export class Ledger {
  readonly file: string;
  readonly bootId: string;
  private readonly notify: Notifier;
  private readonly now: () => Date;
  private readonly config: () => SpendConfig;
  private readonly enforce: () => boolean;
  private readonly giveBackSlot?: (slot: HeldSlot) => Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(o: LedgerOptions = {}) {
    this.file = path.join(o.dir ?? path.join(dataDir(), "spend"), "ledger.json");
    this.bootId = o.bootId ?? randomUUID();
    this.notify = o.notify ?? sendNtfy;
    this.now = o.now ?? (() => new Date());
    this.config = o.config ?? spendConfig;
    this.enforce = o.enforce ?? isDeployed;
    this.giveBackSlot = o.giveBackSlot;
  }

  private async load(): Promise<LedgerState> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fresh(this.now().toISOString());
      throw e;
    }
    try {
      const s = JSON.parse(raw) as LedgerState;
      if (s?.version === 1 && s.open && s.entries) return s;
      throw new Error("unexpected shape");
    } catch (e) {
      // Keep the unreadable file for the owner, and start again rather than stop all research.
      console.error(`[spend] ledger file is unreadable (${String(e)}); keeping it as ledger.corrupt.json and starting a new record`);
      await fs.rename(this.file, `${this.file.replace(/\.json$/, "")}.corrupt.json`).catch(() => {});
      return fresh(this.now().toISOString());
    }
  }

  private async save(s: LedgerState): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(s, null, 2) + "\n", "utf8");
    await fs.rename(tmp, this.file);
  }

  /** Run one change at a time: load, settle stale reserves, apply `fn`, save. Alerts are sent after the save. */
  private async mutate<T>(fn: (s: LedgerState, alerts: [string, string][]) => T): Promise<T> {
    const alerts: [string, string][] = [];
    const slots: HeldSlot[] = [];
    const step = this.chain.then(async () => {
      const s = await this.load();
      this.settleStale(s, alerts, slots);
      const result = fn(s, alerts);
      await this.save(s);
      return result;
    });
    this.chain = step.catch(() => {});
    const result = await step;
    // The stale reserves are gone from the saved file, so each slot is given back once.
    for (const slot of slots) await this.giveBackSlot?.(slot).catch((e) => console.warn("[spend] could not give back a slot", e));
    for (const [title, msg] of alerts) await this.notify(title, msg).catch((e) => console.warn("[spend] alert failed", e));
    return result;
  }

  private settleStale(s: LedgerState, alerts: [string, string][], slots: HeldSlot[]): void {
    for (const r of Object.values(s.open)) {
      if (r.bootId === this.bootId) continue;
      delete s.open[r.runId];
      if (r.queued && r.slot) slots.push(r.slot);
      // A run that was still waiting in the queue never spent anything.
      this.addEntry(
        s,
        { at: this.now().toISOString(), kind: "run", slug: r.slug, runId: r.runId, costUsd: r.queued ? 0 : r.reservedUsd, parts: null, outcome: r.queued ? "interrupted_while_waiting" : "interrupted", apiKeySource: null, visitor: r.visitor, durationMs: null },
        alerts,
      );
    }
  }

  private addEntry(s: LedgerState, e: Entry, alerts: [string, string][]): void {
    e.costUsd = round(e.costUsd);
    s.entries.push(e);
    while (s.entries.length > MAX_ENTRIES) {
      const old = s.entries.shift()!;
      s.older.count++;
      s.older.usd = round(s.older.usd + old.costUsd);
    }
    s.totalUsd = round(s.totalUsd + e.costUsd);
    if (e.kind === "run") s.runCount++;
    const cfg = this.config();
    for (const t of cfg.alertUsd) {
      if (s.totalUsd >= t && !s.alertsSent.includes(t)) {
        s.alertsSent.push(t);
        alerts.push(["Spending alert", `OAuth guides server: estimated spend reached ${money(s.totalUsd)} of the ${money(cfg.capUsd)} limit. ${s.runCount} runs so far.`]);
      }
    }
  }

  /**
   * Hold money for a run. `ok: false` when the cap would be passed (only enforced on the server).
   * Settled spend plus ALL open reserves never passes the cap. But the reserves of runs that still wait are not the
   * spending limit being reached, so the refusal says which it was:
   *  - reason "cap": settled spend + reserves of runs that started + this reserve would pass the cap (the real limit).
   *  - reason "waiting": that fits, but not once the reserves of waiting runs are counted too.
   */
  reserve(r: { runId: string; slug: string; visitor: string | null; queued?: boolean; slot?: HeldSlot }): Promise<{ ok: true } | { ok: false; reason: "cap" | "waiting" }> {
    return this.mutate((s, alerts) => {
      const cfg = this.config();
      const all = Object.values(s.open);
      const open = all.reduce((a, x) => a + x.reservedUsd, 0);
      const started = all.filter((x) => !x.queued).reduce((a, x) => a + x.reservedUsd, 0);
      if (this.enforce() && s.totalUsd + open + cfg.runReserveUsd > cfg.capUsd) {
        if (s.totalUsd + started + cfg.runReserveUsd > cfg.capUsd) {
          if (!s.capAlertSent) {
            s.capAlertSent = true;
            alerts.push(["Spending limit reached", `OAuth guides server: new runs are stopped. Estimated spend is ${money(s.totalUsd)} with ${money(open)} held for runs in progress or waiting, against the ${money(cfg.capUsd)} limit. ${s.runCount} runs so far.`]);
          }
          return { ok: false as const, reason: "cap" as const };
        }
        return { ok: false as const, reason: "waiting" as const };
      }
      s.open[r.runId] = { runId: r.runId, slug: r.slug, visitor: r.visitor, reservedUsd: cfg.runReserveUsd, startedAt: this.now().toISOString(), bootId: this.bootId, ...(r.queued ? { queued: true } : {}), ...(r.slot ? { slot: r.slot } : {}) };
      return { ok: true as const };
    });
  }

  /** A queued run began: from now on a restart settles its reserve at the full amount, as for any run that started. */
  markStarted(runId: string): Promise<void> {
    return this.mutate((s) => {
      if (s.open[runId]) delete s.open[runId].queued;
    });
  }

  /**
   * Read-only: true when settled spend plus the reserves of runs that started is already at or over the cap (only
   * enforced on the server). Used before a paid triage call. It reserves nothing and writes nothing. Reserves of runs
   * that still wait do not count: that is not the limit being reached, and the queue limit handles it. Started reserves
   * left by an earlier process count at their reserve amount, which is what settling them would charge.
   */
  atCap(): Promise<boolean> {
    const step = this.chain.then(async () => {
      if (!this.enforce()) return false;
      const s = await this.load();
      const started = Object.values(s.open).filter((x) => !x.queued).reduce((a, x) => a + x.reservedUsd, 0);
      return s.totalUsd + started >= this.config().capUsd;
    });
    this.chain = step.then(() => {}, () => {});
    return step;
  }

  /** Drop a reserve for a run that never started (for example two runs were already busy). Writes no entry. */
  release(runId: string): Promise<void> {
    return this.mutate((s) => void delete s.open[runId]);
  }

  /** Replace a run's reserve with what it really cost (estimated). */
  settle(runId: string, r: { costUsd: number; parts?: Entry["parts"]; outcome: string; apiKeySource: string | null; durationMs: number | null; unmeasuredQueries?: number; slug?: string; visitor?: string | null }): Promise<void> {
    return this.mutate((s, alerts) => {
      const o = s.open[runId];
      delete s.open[runId];
      this.addEntry(
        s,
        {
          at: this.now().toISOString(),
          kind: "run",
          slug: o?.slug ?? r.slug ?? null,
          runId,
          costUsd: r.costUsd,
          parts: r.parts ?? null,
          outcome: r.outcome,
          apiKeySource: r.apiKeySource,
          visitor: o?.visitor ?? r.visitor ?? null,
          durationMs: r.durationMs,
          ...(r.unmeasuredQueries ? { unmeasuredQueries: r.unmeasuredQueries } : {}),
        },
        alerts,
      );
    });
  }

  /** A small call outside a run (triage and so on). No reserve. */
  record(e: Omit<Entry, "at">): Promise<void> {
    return this.mutate((s, alerts) => this.addEntry(s, { ...e, at: this.now().toISOString() }, alerts));
  }

  /** Start a new period (the monthly credit renewed): total, alerts and the cap alert are cleared. Open reserves stay. */
  reset(): Promise<void> {
    return this.mutate((s) => {
      s.periodStart = this.now().toISOString();
      s.totalUsd = 0;
      s.runCount = 0;
      s.older = { count: 0, usd: 0 };
      s.entries = [];
      s.alertsSent = [];
      s.capAlertSent = false;
    });
  }

  snapshot(): Promise<Snapshot> {
    return this.mutate((s) => {
      const cfg = this.config();
      const day = this.now().toISOString().slice(0, 10);
      return {
        ...JSON.parse(JSON.stringify(s)),
        openReserveUsd: round(Object.values(s.open).reduce((a, x) => a + x.reservedUsd, 0)),
        activeRuns: Object.keys(s.open).length,
        runsToday: s.entries.filter((e) => e.kind === "run" && e.at.slice(0, 10) === day).length,
        capUsd: cfg.capUsd,
        alertUsd: cfg.alertUsd,
        enforcing: this.enforce(),
      };
    });
  }
}

const g = globalThis as unknown as { __guideLedger?: Ledger };
export const getLedger = (): Ledger =>
  (g.__guideLedger ??= new Ledger({
    giveBackSlot: (slot) => {
      const cfg = spendConfig();
      return getVisitors().giveBack(slot.id, { perDay: cfg.dailyNewGuides, max: cfg.newGuidesBalanceMax }, slot.counted);
    },
  }));
