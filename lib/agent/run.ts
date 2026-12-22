/**
 * runGuide: the one entry point used by the HTTP route and the CLI.
 *
 * Flow: free checks (junk input, a guide with this address, a misspelling of a library guide: ask) -> triage (one web
 *   search or two: a misspelling or no such app: ask) -> (existing guide? return it) -> (run in progress for this slug? attach)
 *   -> Composio check (early answer) -> research agent -> quote check -> checker pass
 *   -> correction of claims the checker did not fully support -> computed difficulty -> save guide -> done.
 * When the searchers found nothing and read the provider's own site, code writes a "no way to connect" page instead,
 * with no writer and no checks (foundNothing in findings.ts, Aryan, 13 December 2026).
 *
 * One shared run per slug. At most two runs execute at once; a new run that finds both slots busy waits in a first-in
 * first-out queue (in memory, at most RUN_QUEUE_MAX waiting) and starts by itself when a run ends. Every event is saved to data/runs/<runId>.json.
 */
import { savedRegistration, selfRegisteringToolkit } from "./registration";
import { providerDomain } from "../guide/registration";
import { walkthroughOn, walkthroughStage } from "./walkthrough-stage";
import { lookAtConsole, saveScreenshot } from "./console-look";
import { registrationLine, withoutRequest, REGISTRATION_REASONS, type RegistrationCheck } from "../guide/registration";
import { consoleLine, noLook } from "../guide/console-look";
import { ADULT_MESSAGE, isAdultName, isHiddenGuide } from "../guide/adult";
import { deriveOutcome, finishedStatus } from "../guide/outcome";
import { computeDifficulty } from "../guide/difficulty";
import {
  FACT_KEYS,
  type WrittenGuide,
  type Claim,
  type ClaimInput,
  type DoneData,
  type EarlyAnswerData,
  type EventKind,
  type FactKey,
  type Guide,
  type LogoEventData,
  type RunEvent,
  type RunRecord,
} from "../guide/schema";
import { readGuide, readRun, saveGuide, saveRun, saveTranscript } from "../guide/store";
import { requiredClaimIds, runChecker, summarizeChecks } from "./checker";
import { proveClaims, repairClaims } from "./correct";
import { checkAnswers, claimTexts } from "./answers";
import { factInputsOf } from "../guide/answers";
import { slotsOf } from "../guide/slots";
import { findQuote } from "../guide/quote-check";
import { findOauthMetadata, metadataNote } from "./oauth-metadata";
import { checkText, rewriteRemoved } from "./text-check";
import { checkComposio } from "./composio";
import { RunContext } from "./context";
import { researchPrompt } from "./prompt";
import { RESEARCH_MODEL, runResearch, type ResearchOutcome, type StepRuleContext } from "./research";
import { runSearch, saveFindings, searchPrompt, type SearchOutcome } from "./searcher";
import { foundNothing, QUESTION_LABELS, type FindingsStore } from "./findings";
import { signUpStoppedAtStep } from "../guide/walkthrough";
import { runWriter } from "./writer";
import { ASK_MSG, isCacheable, freeMisspelling, precheck, slugify, spellingCandidates, triage, triageKey, type Ask, type TriageResult } from "./triage";
import { listGuides } from "../guide/store";
import { isDeployed, MSG, spendConfig } from "../spend/config";
import { getLedger, type Ledger } from "../spend/ledger";
import { AuthSourceError, BudgetExceededError, currentMeter, RunMeter, RunTimeoutError, withMeter } from "../spend/meter";
import type { QueryUsage, RunUsage } from "../spend/usage";
import { activityEnabled, finishedText, refusalAlert, sendActivity, startedText, visitorTag } from "../spend/activity";
import { sendNtfy, type Notifier } from "../spend/notify";
import { trackRunEnded } from "../analytics/server";
import { getVisitors, type VisitorLimits } from "../spend/visitor";
import { verifyClaims } from "./verify";
import { safeGet } from "./web";
import { fetchLogo, type SavedLogo } from "./logo";
import { checkTiming, costCaseProblems } from "../guide/timing";
import { provenDate } from "../guide/wait";
import { composioConnects, withSessionCodeStep } from "../guide/session-code";
import { cleanMarks, countMarks, dropRemoved, referenceProblems, sectionClaimsToTextClaims } from "../guide/references";
import { ownCodeProblems, ownCodeWarnings, stepProblems } from "../guide/step-rules";

export const MAX_CONCURRENT_RUNS = 2;
/** Triage results kept in memory, by normalised input. The oldest are dropped first. */
export const TRIAGE_CACHE_SIZE = 500;

type Listener = (e: RunEvent) => void;
/** A run waiting for a free slot. `begin` starts it, `abort` fails it when it could not be started. */
type QueuedRun = { runId: string; begin: () => void; abort: (e: unknown) => Promise<void>; announce: (ahead: number) => void };
type ActiveRun = {
  record: RunRecord;
  listeners: Set<Listener>;
  finished: Promise<RunOutcome>;
  saveTimer: NodeJS.Timeout | null;
  meter: RunMeter;
  /** What the run's queries used so far, the pre-run check first. */
  usage: () => RunUsage;
};

export type RunOutcome = { ok: true; guide: Guide } | { ok: false; error: string };

export type StartResult =
  | {
      ok: true;
      runId: string;
      slug: string;
      /** "cached": a saved guide was returned without a new run (runId is the run that made it). */
      mode: "started" | "attached" | "cached";
      finished: Promise<RunOutcome>;
    }
  /** ask: no run started because the visitor is asked a question first (a spelling, or the app's website). */
  | { ok: false; error: string; httpStatus: number; ask?: Ask };

// Kept on globalThis so that Next.js route bundles and hot reloads share one registry.
// `active` holds every run that exists in memory, waiting or executing. `executing` counts the ones that are executing.
type Registry = { active: Map<string, ActiveRun>; bySlug: Map<string, string>; executing: number; queue: QueuedRun[] };
const g = globalThis as unknown as { __guideRuns?: Registry };
const registry: Registry = (g.__guideRuns ??= { active: new Map(), bySlug: new Map(), executing: 0, queue: [] });
// Triage results already paid for, and how many triage calls are in flight now (across all visitors).
const tg = globalThis as unknown as { __guideTriage?: { cache: Map<string, TriageResult>; inFlight: number } };
const triageState = (tg.__guideTriage ??= { cache: new Map(), inFlight: 0 });

export function getActiveRun(runId: string): ActiveRun | undefined {
  return registry.active.get(runId);
}

/** The id of the run in memory for this guide, waiting or executing, or null. */
export function activeRunForSlug(slug: string): string | null {
  const id = registry.bySlug.get(slug);
  return id && registry.active.has(id) ? id : null;
}

/**
 * Subscribe to a run's events. Calls `listener` for every past event first, then for live ones.
 * Returns null if the run is not in memory (read data/runs/<runId>.json instead).
 */
export function subscribe(runId: string, listener: Listener): { unsubscribe: () => void; finished: Promise<RunOutcome> } | null {
  const run = registry.active.get(runId);
  if (!run || isHiddenGuide(run.record.slug)) return null;
  for (const e of run.record.events) listener(e);
  run.listeners.add(listener);
  return { unsubscribe: () => run.listeners.delete(listener), finished: run.finished };
}

/** What runGuide uses from outside. Tests replace these so that no model is called. */
export type RunDeps = {
  triage: typeof triage;
  readGuide: typeof readGuide;
  execute: typeof execute;
  ledger: Ledger;
  visitors: VisitorLimits;
  /** Sends the activity alerts. Tests replace it. */
  notify: Notifier;
  triageCache: Map<string, TriageResult>;
  /** Names and slugs of the library's guides, for the free spelling check. */
  library: () => Promise<{ name: string; slug: string }[]>;
};
const balanceOf = (cfg: { dailyNewGuides: number; newGuidesBalanceMax: number }) => ({ perDay: cfg.dailyNewGuides, max: cfg.newGuidesBalanceMax });

/** The library as the search box shows it: a name without a bracketed note ("Trello" from "Trello (Atlassian)"). */
const libraryNames = async () => (await listGuides()).map((g) => ({ name: g.name.replace(/\s*\(.*\)\s*$/, "") || g.name, slug: g.slug }));

const realDeps = (): RunDeps => ({ triage, readGuide, execute, ledger: getLedger(), visitors: getVisitors(), triageCache: triageState.cache, notify: sendNtfy, library: libraryNames });

/** Runs executing now (not counting the ones waiting in the queue). */
export function activeRunCount(): number {
  return registry.executing;
}

/** Runs waiting for a free slot. */
export function queuedRunCount(): number {
  return registry.queue.length;
}

/** Start waiting runs, first in first out, while a slot is free. Called whenever a run ends or fails to start. */
function drainQueue(): void {
  while (registry.executing < MAX_CONCURRENT_RUNS && registry.queue.length > 0) {
    const next = registry.queue.shift()!;
    // Start the run first: it is already off the queue, so nothing below may lose it.
    try {
      next.begin();
    } catch (e) {
      // A run that cannot start fails alone. The loop goes on with the next one.
      void next.abort(e).catch((err) => console.error("[queue] could not fail a run that did not start", err));
    }
    // Then tell the runs that are still waiting where they are. An error here is logged and ignored.
    registry.queue.forEach((q, i) => {
      try {
        q.announce(i);
      } catch (e) {
        console.error("[queue] could not announce a position", e);
      }
    });
  }
}

export async function runGuide(
  input: string,
  opts: {
    refresh?: boolean;
    onEvent?: Listener;
    /** Hashed visitor id from the route (see lib/spend/visitor.ts). */
    visitor?: string | null;
    /** True when the request carried the admin secret. Admin runs skip the visitor limit and may refresh on the server. */
    admin?: boolean;
    /** The visitor chose "No, research what I typed": no spelling suggestion is offered again. */
    exact?: boolean;
    deps?: Partial<RunDeps>;
  } = {},
): Promise<StartResult> {
  const deps = { ...realDeps(), ...opts.deps };
  const deployed = isDeployed();
  const cfg = spendConfig();
  const visitor = opts.visitor ?? null;
  // What the spend record stores as the visitor: admin runs are marked so the spend page can say so.
  const ledgerVisitor = opts.admin ? "admin" : visitor;
  const fail = (error: string, httpStatus: number): Extract<StartResult, { ok: false }> => ({ ok: false, error, httpStatus });
  // 409: no run started; the page asks the visitor a question instead.
  const ask = (error: string, question: Ask): Extract<StartResult, { ok: false }> => ({ ok: false, error, httpStatus: 409, ask: question });
  const exact = opts.exact === true;
  const cached = (g: Guide): StartResult => ({ ok: true, runId: g.runId, slug: g.slug, mode: "cached", finished: Promise.resolve({ ok: true, guide: g }) });
  // On the server a re-run needs the admin secret. Without it the saved guide is returned, as for any other search.
  const refresh = opts.refresh === true && (!deployed || opts.admin === true);

  // 1. Free: no model, no disk.
  const pre = precheck(input);
  if (pre) return fail(pre, 400);
  // Known adult sites: refused here, for free, for everyone. Triage refuses the ones this list does not know.
  if (isAdultName(input)) return fail(ADULT_MESSAGE, 400);

  // A saved guide that never finished must not freeze its app on the server: a visitor's search for it starts a fresh
  // run (counted and capped like any new run). The admin still gets the saved one. no_oauth and provider_not_found are
  // finished answers and stay cached.
  const usable = (saved: Guide) => !(deployed && !opts.admin && saved.status === "incomplete");

  // 2. Free: the typed text may already be a guide's address ("slack" for the Slack guide).
  if (!refresh) {
    const directSlug = slugify(input);
    const direct = directSlug ? await deps.readGuide(directSlug) : null;
    if (direct && usable(direct)) return cached(direct);
  }

  // 2b. Free: the typed text is a misspelling of a library guide ("gronola" for Granola). Ask before paying for triage,
  // unless the text is exactly an app on Composio's list (a different real app) or the visitor already said no.
  const library = await deps.library().catch(() => []);
  if (!refresh && !exact) {
    const question = freeMisspelling(input, library);
    if (question?.type === "did_you_mean") return ask(ASK_MSG.didYouMean(question.typed, question.name), question);
  }

  // 3. Everything below can cost money. The server must be set up to pay for it with its own key.
  if (deployed && !process.env.ANTHROPIC_API_KEY) return fail(MSG.notConfigured, 503);

  // 4. Triage: one small model call that names the provider. It is paid for, so on the server it is limited: a result
  // already known is reused, only a few calls run at once, the cap must not be reached, and each visitor has a daily count.
  type Refused = ReturnType<typeof fail>;
  // True when this request already used one of the visitor's daily searches (its name check was paid for).
  let searchCounted = false;
  // What the pre-run check of this request used. Empty when its result was already known.
  let beforeQueries: QueryUsage[] = [];
  const paidTriage = async (): Promise<TriageResult | Refused> => {
    if (deployed && triageState.inFlight >= cfg.triageMaxConcurrent) return fail(MSG.triageBusy, 429);
    triageState.inFlight++;
    try {
      if (deployed) {
        if (await deps.ledger.atCap()) {
          if (!opts.admin) refusalAlert(deps.notify, "spending cap", visitor);
          return fail(MSG.capReached, 429);
        }
        if (!opts.admin) {
          const search = await deps.visitors.takeSearch(visitor ?? "unknown", cfg.visitorSearchesPerDay);
          if (!search.ok) {
            refusalAlert(deps.notify, "search limit", visitor);
            return fail(MSG.visitorSearchLimit(cfg.visitorSearchesPerDay), 429);
          }
          searchCounted = true;
        }
      }
      const tMeter = new RunMeter(1, "triage");
      beforeQueries = tMeter.queries;
      const tStart = Date.now();
      const record = (slug: string | null, outcome: string) =>
        deps.ledger
          .record({ kind: "triage", slug, runId: null, costUsd: tMeter.spentUsd, parts: tMeter.breakdown(), outcome, apiKeySource: tMeter.apiKeySource, visitor: ledgerVisitor, durationMs: Date.now() - tStart })
          .catch((e) => console.warn("[spend] could not record triage", e));
      let result: TriageResult;
      try {
        const candidates = spellingCandidates(input, library);
        result = await withMeter(tMeter, () => deps.triage(input, { exact, candidates, librarySlugs: new Set(library.map((l) => l.slug)) }));
      } catch (e) {
        await record(null, "triage_error");
        if (e instanceof AuthSourceError) return fail(MSG.notConfigured, 503);
        throw e;
      }
      const outcome = result.ok ? "triage_ok" : result.unavailable ? "triage_error" : result.ask?.type === "did_you_mean" ? "triage_typo" : result.ask?.type === "no_app" ? "triage_no_app" : result.ask ? "triage_not_found" : "triage_rejected";
      await record(result.ok ? result.slug : null, outcome);
      // The model call failed: on the server no run starts, and nothing is remembered, so the next search tries again.
      if (!result.ok && result.unavailable) return fail(result.message, 503);
      if (isCacheable(result)) {
        deps.triageCache.set(triageKey(input, exact), result);
        while (deps.triageCache.size > TRIAGE_CACHE_SIZE) deps.triageCache.delete(deps.triageCache.keys().next().value!);
      }
      return result;
    } finally {
      triageState.inFlight--;
    }
  };
  let verdict = deps.triageCache.get(triageKey(input, exact));
  if (!verdict) {
    const paid = await paidTriage();
    if ("httpStatus" in paid) return paid;
    verdict = paid;
  }
  if (!verdict.ok) return verdict.ask ? ask(verdict.message, verdict.ask) : fail(verdict.message, 400);
  const t = verdict;
  // A guide hidden by hand (HIDDEN_GUIDES): no new run starts for it.
  if (isHiddenGuide(t.slug)) return fail(MSG.hiddenGuide, 400);

  // 5. A run for this guide is already going: join it. Free and not limited.
  const attach = (activeId: string): StartResult => {
    const sub = opts.onEvent ? subscribe(activeId, opts.onEvent) : null;
    const run = registry.active.get(activeId)!;
    return { ok: true, runId: activeId, slug: t.slug, mode: "attached", finished: sub?.finished ?? run.finished };
  };
  const activeId = registry.bySlug.get(t.slug);
  if (activeId && registry.active.has(activeId)) return attach(activeId);

  // 6. A saved guide: free and not limited.
  if (!refresh) {
    const existing = await deps.readGuide(t.slug);
    if (existing && usable(existing)) return cached(existing);
  }

  // 6b. A new run would have to wait, and the queue is already full: refuse before anything is taken.
  const mustWait = () => registry.executing >= MAX_CONCURRENT_RUNS || registry.queue.length > 0;
  const queueIsFull = () => registry.queue.length >= cfg.runQueueMax;
  if (mustWait() && queueIsFull()) {
    if (!opts.admin) refusalAlert(deps.notify, "queue full", visitor);
    return fail(MSG.queueFull, 429);
  }

  // 7. From here a new run would start. The per-visitor and the whole-server daily limits (admin runs are exempt).
  // With no per-visitor limit (the default) only the server balance is used and nothing is counted for the visitor.
  let slotOf: string | null = null;
  let slotCounted = false;
  let counts: { visitorCount?: number; serverLeft: number } | undefined;
  if (deployed && !opts.admin) {
    const id = visitor ?? "unknown";
    // Every new run also counts one against the visitor's daily searches, so repeating a search whose name check is
    // remembered cannot start run after run. Not counted twice: a request whose name check was paid already counted.
    if (!searchCounted) {
      const search = await deps.visitors.takeSearch(id, cfg.visitorSearchesPerDay);
      if (!search.ok) {
        refusalAlert(deps.notify, "search limit", visitor);
        return fail(MSG.visitorSearchLimit(cfg.visitorSearchesPerDay), 429);
      }
      searchCounted = true;
    }
    const slot = await deps.visitors.take(id, cfg.visitorNewGuidesPerDay, balanceOf(cfg));
    if (!slot.ok) {
      refusalAlert(deps.notify, slot.reason === "daily" ? "server daily limit" : "visitor daily limit", visitor);
      return fail(slot.reason === "daily" ? MSG.dailyLimit : MSG.visitorLimit(cfg.visitorNewGuidesPerDay), 429);
    }
    slotOf = id;
    slotCounted = Number.isFinite(cfg.visitorNewGuidesPerDay);
    counts = { visitorCount: slotCounted ? slot.used : undefined, serverLeft: slot.left };
  }
  // The slot goes back at most once, whichever path asks first.
  let slotReturned = false;
  const giveSlotBack = (): Promise<void> => {
    if (!slotOf || slotReturned) return Promise.resolve();
    slotReturned = true;
    return deps.visitors.giveBack(slotOf, balanceOf(cfg), slotCounted).catch(() => {});
  };

  // 8. The spending cap: hold the run's reserve.
  const runId = `${t.slug}-${Date.now().toString(36)}`;
  // Every reserve is taken marked as waiting, whether or not the run will wait, and begin() clears the mark once the run
  // starts. A restart settles a reserve still marked at zero and gives its slots back (it never started).
  const reserved = await deps.ledger.reserve({ runId, slug: t.slug, visitor: ledgerVisitor, queued: true, slot: slotOf ? { id: slotOf, counted: slotCounted } : undefined });
  if (!reserved.ok) {
    await giveSlotBack();
    // Refused only because of the reserves of waiting runs: not the spending limit, so no cap message and no cap alert.
    if (reserved.reason === "waiting") {
      if (!opts.admin) refusalAlert(deps.notify, "queue full", visitor);
      return fail(MSG.queueFull, 429);
    }
    if (!opts.admin) refusalAlert(deps.notify, "spending cap", visitor);
    return fail(MSG.capReached, 429);
  }

  // 9. Two requests for the same new app both get here, because the check in step 5 came before the awaits above.
  // Look again now. There must be no await between this check and registering the run in step 10.
  const startedMeanwhile = registry.bySlug.get(t.slug);
  if (startedMeanwhile && registry.active.has(startedMeanwhile)) {
    await deps.ledger.release(runId).catch(() => {});
    await giveSlotBack();
    return attach(startedMeanwhile);
  }

  // 9b. Both slots busy: the run waits in the queue (its reserve and slot stay taken). The queue has a maximum length.
  // The state is read again here, because it may have changed during the awaits above. No await until the run is registered.
  const queued = mustWait();
  if (queued && queueIsFull()) {
    await deps.ledger.release(runId).catch(() => {});
    await giveSlotBack();
    if (!opts.admin) refusalAlert(deps.notify, "queue full", visitor);
    return fail(MSG.queueFull, 429);
  }

  // 10. Register the run. It exists, with events, from now on, whether it waits or starts at once.
  const meter = new RunMeter(cfg.runMaxUsd, runId);
  const record: RunRecord = {
    runId,
    slug: t.slug,
    input,
    providerName: t.name,
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    events: [],
    error: null,
    apiKeySource: null,
    estimatedCostUsd: null,
  };
  const usage = (): RunUsage => ({ version: 1, queries: [...beforeQueries, ...meter.queries] });
  record.usage = usage();
  let resolveFinished!: (o: RunOutcome) => void;
  const finished = new Promise<RunOutcome>((r) => (resolveFinished = r));
  const run: ActiveRun = { record, listeners: new Set(), finished, saveTimer: null, meter, usage };
  if (opts.onEvent) run.listeners.add(opts.onEvent);
  registry.active.set(runId, run);
  registry.bySlug.set(t.slug, runId);

  // Event times count from t0: the time the run was queued while it waits, then the time it starts, so the run page's
  // timer and phases measure the research and not the wait.
  let t0 = Date.now();
  // Set once the run has ended. Work that was given up on (time limit) may still call emit later; that is ignored.
  let ended = false;
  const emit = (kind: EventKind, message: string, extra: { url?: string; data?: Record<string, unknown>; agent?: string } = {}) => {
    if (ended) return;
    const e: RunEvent = { seq: record.events.length + 1, at: new Date().toISOString(), elapsedMs: Date.now() - t0, kind, message, ...extra };
    record.events.push(e);
    for (const l of run.listeners) {
      try {
        l(e);
      } catch {
        /* a broken listener must not stop the run */
      }
    }
    scheduleSave(run);
  };
  const forget = () => {
    registry.active.delete(runId);
    if (registry.bySlug.get(t.slug) === runId) registry.bySlug.delete(t.slug);
  };

  // Tells a waiting run how many waiting runs are ahead of it. Says nothing again until that number changes.
  let lastAhead = -1;
  const announce = (ahead: number) => {
    if (ahead === lastAhead) return;
    lastAhead = ahead;
    const text = ahead === 0 ? "You are next." : `${ahead} ${ahead === 1 ? "guide is" : "guides are"} ahead of this one.`;
    emit("status", `Waiting for a free slot. ${text}`, { data: { queued: true, ahead, providerName: t.name, slug: t.slug } });
  };

  // Start executing. Used for a run that starts at once and for a queued run when a slot frees.
  // The slot is taken here, synchronously, so the drain loop counts it. The rest goes on in startRun.
  let started = false;
  const begin = () => {
    started = true;
    registry.executing++;
    t0 = Date.now();
    record.startedAt = new Date().toISOString();
    void startRun().catch((e) => console.error("[run] unexpected error while starting a run", e));
  };

  const startRun = async () => {
    // The mark that says "waiting" is cleared first. If that fails the run fails with it, through the normal abort path,
    // which frees its slot; then the next waiting run starts.
    try {
      await deps.ledger.markStarted(runId);
    } catch (e) {
      console.error("[run] could not mark the reserve of a run as started", e);
      try {
        await abort(e);
      } finally {
        drainQueue();
      }
      return;
    }
    // The first check's answer is kept on this event, so a run's record shows what triage said and why.
    const triageAnswer = { reason: t.reason ?? null, searches: t.searches ?? [], site: t.site ?? null, website: t.website, docsUrl: t.docsUrlGuess };
    emit("status", `Writing a guide for ${t.name}`, { data: { providerName: t.name, slug: t.slug, triage: triageAnswer } });
    let work: Promise<Guide>;
    try {
      work = withMeter(meter, () => deps.execute(record, emit, { name: t.name, website: t.website, docsUrlGuess: t.docsUrlGuess, typed: input }));
    } catch (e) {
      // execute threw before it returned a promise: the run never started.
      try {
        await abort(e);
      } finally {
        drainQueue();
      }
      return;
    }
    // The whole-run time limit. The work is not cancelled (it cannot be): the meter is told to refuse every new query and
    // execute checks it before saving, so what is still running ends by itself and saves nothing. Its late result is ignored.
    work.catch(() => {});
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new RunTimeoutError();
        meter.abandon(err);
        reject(err);
      }, cfg.runMaxMinutes * 60 * 1000);
    });
    let outcome: RunOutcome | undefined;
    // Whatever happens below, the run's slot is freed once and the queue moves on.
    try {
      try {
        const guide = await Promise.race([work, limit]);
        record.status = "done";
        const done: DoneData = { slug: guide.slug, status: guide.status, outcome: guide.outcome, costUsd: guide.run.costUsd, durationMs: Date.now() - t0 };
        emit("done", guide.outcome === "provider_not_found" ? "No such provider was found" : guide.status === "complete" ? "Guide ready" : guide.status === "no_oauth" ? "Guide ready: this provider has no OAuth" : guide.status === "oauth_unknown" ? "Guide ready: no page from this provider says whether it offers OAuth" : `Guide saved, but incomplete: ${guide.incompleteReason}`, { data: done });
        outcome = { ok: true, guide };
      } catch (err) {
        record.status = "error";
        record.error = String(err instanceof Error ? err.message : err);
        emit("error", `The run failed: ${record.error}`);
        outcome = { ok: false, error: record.error };
      }
      clearTimeout(timer);
      ended = true;
      const result = outcome;
      record.finishedAt = new Date().toISOString();
      record.apiKeySource = meter.apiKeySource;
      record.estimatedCostUsd = Math.round(meter.spentUsd * 10000) / 10000;
      // A copy: queries that were given up on (time limit) and end later do not change the saved record.
      record.usage = usage();
      if (run.saveTimer) clearTimeout(run.saveTimer);
      await saveRun(record).catch(() => {});
      // The run's real estimated cost replaces its reserve, whatever way the run ended.
      const label = result.ok ? (result.guide.status === "incomplete" ? "incomplete" : "done") : meter.fatal instanceof BudgetExceededError ? "stopped_by_run_cap" : meter.fatal instanceof AuthSourceError ? "refused_wrong_login" : meter.fatal instanceof RunTimeoutError ? "stopped_by_time_limit" : "failed";
      await deps.ledger
        .settle(runId, { costUsd: meter.spentUsd, parts: meter.breakdown(), outcome: label, apiKeySource: meter.apiKeySource, durationMs: Date.now() - t0, unmeasuredQueries: meter.unmeasured, slug: t.slug, visitor: ledgerVisitor })
        .catch((e) => console.error("[spend] could not settle the run in the spend record", e));
      void finishedAlert(deps, t.name, result, Date.now() - t0, meter.spentUsd);
      // PostHog, only when POSTHOG_KEY is set. Never throws, never waits.
      trackRunEnded({ ok: result.ok, app: t.name, appSlug: t.slug, runId, estimatedCostUsd: meter.spentUsd, durationMs: Date.now() - t0, outcome: label, guideStatus: result.ok ? result.guide.status : undefined, error: result.ok ? undefined : result.error, admin: opts.admin === true, usage: record.usage });
      // A run that failed before any paid research does not use up the daily slot.
      if (!result.ok && meter.queriesStarted === 0) await giveSlotBack();
    } catch (e) {
      console.error("[run] could not finish a run cleanly", e);
    } finally {
      clearTimeout(timer);
      ended = true;
      forget();
      registry.executing--;
      resolveFinished(outcome ?? { ok: false, error: "The run ended unexpectedly." });
      try {
        drainQueue();
      } catch (e) {
        console.error("[queue] could not start the next waiting run", e);
      }
    }
  };

  // A run that could not be started fails alone: it gets a plain error event, and its reserve and slot are released.
  const abort = async (e: unknown) => {
    if (started) registry.executing--;
    started = false;
    forget();
    const message = String(e instanceof Error ? e.message : e);
    record.status = "error";
    record.error = message;
    t0 = Date.now();
    emit("error", `The run could not start: ${message}`);
    record.finishedAt = new Date().toISOString();
    record.usage = usage();
    if (run.saveTimer) clearTimeout(run.saveTimer);
    await saveRun(record).catch(() => {});
    await deps.ledger.release(runId).catch(() => {});
    await giveSlotBack();
    trackRunEnded({ ok: false, app: t.name, appSlug: t.slug, runId, estimatedCostUsd: meter.spentUsd, durationMs: 0, outcome: "could_not_start", error: message, admin: opts.admin === true, usage: record.usage });
    resolveFinished({ ok: false, error: message });
  };

  // The "New guide requested" alert, once, when the run is accepted. It says when the run has to wait.
  const ahead = registry.queue.length;
  sendActivity(deps.notify, ...startedText({ name: t.name, tag: visitorTag(visitor, opts.admin === true), admin: opts.admin === true, ...counts, serverPerDay: cfg.dailyNewGuides, serverMax: cfg.newGuidesBalanceMax, queuedBehind: queued ? ahead : undefined }));

  if (queued) {
    registry.queue.push({ runId, begin, abort, announce });
    announce(ahead);
  } else {
    try {
      begin();
    } catch (e) {
      void abort(e).catch((err) => console.error("[run] could not fail a run that did not start", err));
    }
  }

  return { ok: true, runId, slug: t.slug, mode: "started", finished };
}

/** The "Guide finished" or "Guide failed" alert. Never awaited by the run, never throws. */
async function finishedAlert(deps: RunDeps, name: string, outcome: RunOutcome, durationMs: number, costUsd: number): Promise<void> {
  try {
    if (!activityEnabled()) return;
    let totals: { totalUsd?: number; capUsd?: number } = {};
    try {
      const s = await deps.ledger.snapshot();
      totals = { totalUsd: s.totalUsd, capUsd: s.capUsd };
    } catch {
      /* the alert is sent without the total */
    }
    sendActivity(deps.notify, ...finishedText({ name, ok: outcome.ok, status: outcome.ok ? outcome.guide.status : undefined, error: outcome.ok ? undefined : outcome.error, durationMs, costUsd, ...totals }));
  } catch (e) {
    console.warn("[alert] activity alert failed", e);
  }
}

function scheduleSave(run: ActiveRun) {
  if (run.saveTimer) return;
  run.saveTimer = setTimeout(() => {
    run.saveTimer = null;
    run.record.usage = run.usage();
    saveRun(run.record).catch((e) => console.warn("Could not save run", e));
  }, 400);
}

/** Read a run from memory or disk. */
export async function loadRun(runId: string): Promise<RunRecord | null> {
  const record = registry.active.get(runId)?.record ?? (await readRun(runId));
  return record && isHiddenGuide(record.slug) ? null : record;
}

export type RunUsageView = {
  runId: string;
  slug: string;
  provider: string;
  status: RunRecord["status"];
  startedAt: string;
  finishedAt: string | null;
  /** The sum of every query's estimated cost, the pre-run check included. */
  totalUsd: number;
  apiKeySource: string | null;
  usage: RunUsage;
};

/**
 * What a run's queries used: so far for a run in memory, else from its saved record.
 * Null when there is no such run, or it was saved before usage was recorded.
 */
export async function loadRunUsage(runId: string): Promise<RunUsageView | null> {
  const active = registry.active.get(runId);
  const record = active?.record ?? (await readRun(runId));
  if (!record || isHiddenGuide(record.slug)) return null;
  const usage = active ? active.usage() : record.usage;
  if (!usage) return null;
  const totalUsd = Math.round(usage.queries.reduce((a, q) => a + q.costUsd, 0) * 10000) / 10000;
  // While the run goes on the record has no login yet; the meter knows it once the first query started.
  const apiKeySource = record.apiKeySource ?? active?.meter.apiKeySource ?? null;
  return { runId: record.runId, slug: record.slug, provider: record.providerName, status: record.status, startedAt: record.startedAt, finishedAt: record.finishedAt, totalUsd, apiKeySource, usage };
}

// ---------------------------------------------------------------------------

/** The steps of execute that call a model or the network or write a guide. Only tests replace them. */
export type Stages = {
  checkComposio: typeof checkComposio;
  runSearch: typeof runSearch;
  runWriter: typeof runWriter;
  runChecker: typeof runChecker;
  repairClaims: typeof repairClaims;
  checkAnswers: typeof checkAnswers;
  checkText: typeof checkText;
  findOauthMetadata: typeof findOauthMetadata;
  fetchLogo: typeof fetchLogo;
  /** The provider's registration result saved by an earlier run, or null. No request is sent here: the walkthrough agent decides that. */
  savedRegistration: typeof savedRegistration;
  lookAtConsole: typeof lookAtConsole;
  saveGuide: typeof saveGuide;
  readGuide: typeof readGuide;
  /** Null when the walkthrough is switched off (GUIDE_WALKTHROUGH is not "on"). */
  walkthrough: typeof walkthroughStage | null;
};
const realStages: Stages = { checkComposio, runSearch, runWriter, runChecker, repairClaims, checkAnswers, checkText, findOauthMetadata, fetchLogo, savedRegistration, lookAtConsole, saveGuide, readGuide, walkthrough: walkthroughOn() ? walkthroughStage : null };

/** Said on the guide's second-check summary when the run's budget ended the checks early. */
export const CHECKS_SKIPPED_MSG =
  "Some checks were skipped because the budget for this run was reached. The claims keep the labels they had before the skipped checks.";

export async function execute(
  record: RunRecord,
  emit: RunContext["emit"],
  p: { name: string; website: string | null; docsUrlGuess: string | null; typed: string },
  stages: Partial<Stages> = {},
): Promise<Guide> {
  const S = { ...realStages, ...stages };
  const started = Date.now();
  const ctx = new RunContext(emit);
  // The agents catch their own errors, so a refused query (run cap, wrong login) is noticed here, between stages.
  const stop = () => currentMeter()?.assertOk();
  // Once the writer has produced a guide, running out of budget no longer fails the run: the checks that are left are
  // skipped and the guide is saved with the labels its claims have. A wrong login always fails the run.
  let checksSkipped = false;
  const stopForLogin = () => {
    const f = currentMeter()?.fatal;
    if (f instanceof AuthSourceError) throw f;
  };
  const checkStep = async <T>(step: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    if (checksSkipped) return fallback;
    try {
      stopForLogin();
      const f = currentMeter()?.fatal;
      if (f instanceof BudgetExceededError) throw f;
      return await fn();
    } catch (e) {
      if (!(e instanceof BudgetExceededError)) throw e;
      checksSkipped = true;
      emit("warning", `${step} and the checks after it were skipped: the budget for this run was reached.`);
      return fallback;
    }
  };

  // 0. The logo early, from the website the input points to, so the run page can show it during the run. Runs on
  // its own; nothing waits for it until the final logo below, which is still taken from the guide's own sites.
  let earlyLogo: Promise<SavedLogo | null> | null = null;
  const startEarlyLogo = (url: string) => {
    earlyLogo = S.fetchLogo(record.slug, [url])
      .then((l) => {
        if (l) emit("logo", `Logo found early at ${l.sourceUrl}`, { data: logoEventData(record.slug, l, true) });
        return l;
      })
      .catch(() => null);
  };
  if (p.website) startEarlyLogo(p.website);

  // 1. Early answer from Composio's public pages, within seconds.
  emit("status", "Checking Composio's toolkit page");
  const composio = await S.checkComposio(ctx, record.slug, p.name);
  // A developer console link on Composio's page for this provider.
  const consoleUrl = composio.providerLinks.find((u) => /develop|console|apps|portal/i.test(u)) ?? null;
  if (!earlyLogo && consoleUrl) startEarlyLogo(consoleUrl);
  let consoleUrlChecked = false;
  if (consoleUrl) {
    const r = await safeGet(consoleUrl).catch(() => null);
    consoleUrlChecked = !!r && r.status < 400;
  }
  // The first check's guess at the official developer docs is passed on only when it loads as a web page: a wrong
  // guess would send the searchers to a page that does not exist.
  let docsUrl: string | null = null;
  if (p.docsUrlGuess) {
    const r = await safeGet(p.docsUrlGuess, "text/html").catch(() => null);
    if (r && r.status >= 200 && r.status < 400 && /html/i.test(r.contentType)) docsUrl = r.finalUrl;
  }
  const early: EarlyAnswerData = {
    providerName: p.name,
    composioManagedOAuth: composio.answer.managedOAuth,
    composioToolkitUrl: composio.answer.toolkitUrl,
    composioSupport: composio.answer.support,
    composioToolkit: composio.answer.toolkit ? { name: composio.answer.toolkit.name, url: composio.answer.toolkit.url, auth: composio.answer.toolkit.auth } : null,
    developerConsoleUrl: consoleUrl,
    consoleUrlChecked,
    developerDocsUrl: docsUrl,
  };
  emit(
    "early_answer",
    `${composio.answer.answer}${consoleUrl ? ` Developer console: ${consoleUrl}${consoleUrlChecked ? "" : " (not yet confirmed)"}.` : ""}${docsUrl ? ` Developer docs: ${docsUrl}.` : ""}`,
    { data: early },
  );

  // 2. Research.
  emit("status", "Research started");
  // ownCode: Composio cannot connect this provider, so the developer's own code runs the OAuth flow (as in the prompt).
  const rules: StepRuleContext = { composioConnects: composioConnects(composio.answer), ownCode: composio.answer.managedOAuth === "no" && !composio.answer.toolkitUrl };
  // A search agent hunts for evidence, then a writer writes the guide from its findings.
  // GUIDE_PIPELINE=single runs the earlier single agent that searches and writes in one go.
  const promptInput = { name: p.name, typed: p.typed, website: p.website, composio, consoleUrl, docsUrl };
  const task = researchPrompt(promptInput);
  let search: SearchOutcome | null = null;
  let research: ResearchOutcome;
  /** The searchers found nothing on a site of the provider's they could read: code writes the page, no writer or checks. */
  let byCode = false;
  /** The provider's own registrable domains, for the page code writes when the searchers found nothing. */
  let ownDomains: string[] = [];
  if (process.env.GUIDE_PIPELINE === "single") {
    research = await runResearch(ctx, task, rules);
  } else {
    search = await S.runSearch(ctx, searchPrompt(promptInput));
    stop();
    if (search.problem) emit("warning", search.problem);
    await saveFindings(record.runId, search.store, {
      runId: record.runId,
      durationMs: search.durationMs,
      costUsd: search.costUsd,
      turns: search.turns,
      sendBacks: search.sendBacks,
      stopReason: search.stopReason,
      searchers: search.searchers,
    }).catch((e) => emit("warning", `Could not save the findings: ${String(e)}`));
    ownDomains = [p.website, consoleUrl].map(providerDomain).filter((d): d is string => d !== null);
    byCode = foundNothing(search.store, ctx.pageReads, ownDomains);
    if (byCode) {
      emit("status", `The searchers found nothing about connecting to ${p.name}. The page lists what they checked; no writer is needed.`);
      research = { guide: null, problem: null, costUsd: 0, turns: 0, durationMs: 0, stopReason: "searchers_found_nothing" };
    } else {
      // The developer's own code needs the authorize and token URL, which docs pages often leave out. Code looks for the
      // provider's OAuth settings files; the writer gets every one read in this run as evidence and chooses, with no
      // address forced on it (Granola, 13 December 2026).
      if (rules.ownCode) await S.findOauthMetadata(ctx, p.name, p.website);
      const files = rules.ownCode ? [...ctx.oauthFiles.values()] : [];
      for (const f of files) emit("endpoint", `The provider publishes OAuth server settings: ${f.url}`, { url: f.url });
      research = await S.runWriter(ctx, task + metadataNote(files), search.store, rules);
    }
  }
  // Without a guide, running out of budget fails the run as before. With one, only a wrong login does.
  if (research.guide || byCode) stopForLogin();
  else stop();
  if (research.problem) emit("warning", research.problem);
  await saveTranscript(record.runId, ctx.transcript).catch((e) => emit("warning", `Could not save the agent's transcript: ${String(e)}`));
  // The answer gives each text section its own claims; the stored guide keeps them in one list, textClaims. Each
  // alternate method keeps its own claims, and gets its id and who can try it from code.
  const written = byCode ? foundNothingGuide(p.name, p.website, ctx, siteDescription(ctx, ownDomains)) : research.guide ? sectionClaimsToTextClaims(research.guide) : emptyAgentGuide(p.name, consoleUrl);
  const agentGuide = cleanMarks(written);
  const droppedMarks = countMarks(written) - countMarks(agentGuide);
  if (droppedMarks > 0) emit("warning", `Proof number check: ${droppedMarks} marks pointed to no claim and were removed.`);

  // 3. Quote check.
  const { body, claims } = await verifyClaims(ctx, agentGuide);
  const typed = body as Guide;

  // 3b. Step screenshots: keep only images that were really on a page the agent read, and record that page.
  const imagePage = new Map<string, string>();
  for (const [key, page] of ctx.pages) for (const im of page.images ?? []) if (!imagePage.has(im.url)) imagePage.set(im.url, page.finalUrl ?? key);
  let droppedImages = 0;
  typed.steps = typed.steps.map((s) => {
    const kept = (s.images ?? []).filter((im) => imagePage.has(im.url)).slice(0, 2);
    droppedImages += (s.images ?? []).length - kept.length;
    return { ...s, time: s.time ?? null, images: kept.map((im) => ({ ...im, pageUrl: imagePage.get(im.url)! })) };
  });
  if (droppedImages > 0) emit("warning", `Dropped ${droppedImages} step images that were not found on any page read in this run`);

  // 3c. Step writing rules the agent still broke after its send-back are logged, never hidden.
  if (research.guide) {
    for (const m of [...stepProblems(typed.steps, rules), ...ownCodeProblems(typed.steps, { ...rules, oauthSupported: typed.oauth.supported === "yes" }), ...ownCodeWarnings(typed.steps, { ...rules, oauthSupported: typed.oauth.supported === "yes" })])
      emit("warning", `Step check: ${m}`);
    for (const m of referenceProblems(typed)) emit("warning", `Proof number check: ${m}`);
  }

  // The guide's status, from the writer's OAuth answer and its own steps (before code adds any step).
  const finished = finishedStatus(typed.oauth.supported, typed.steps.length);
  if (research.guide && finished === "oauth_unknown") emit("warning", typed.oauth.supported === "unknown" ? "No page from the provider says whether it offers OAuth: the guide says so and has no steps" : "The writer answered that the provider offers OAuth but wrote no steps: the guide is shown as OAuth unknown");

  // 3d. When Composio can connect the provider, code adds the last Part 1 step: pass the auth config ID in your code.
  if (research.guide && finished === "complete") {
    const name = typed.provider.name.replace(/\s*\(.*\)\s*$/, "").trim() || typed.provider.name;
    typed.steps = withSessionCodeStep({ steps: typed.steps, composio: composio.answer, provider: typed.provider }, name);
  }

  // 3e. A look at the developer console without signing in. Runs beside the checker pass, and never throws. Read in 4e.
  // Creating an app by code is no longer done here: the walkthrough agent asks for it (step 6).
  const skip = byCode ? "no_oauth" : !research.guide ? "research_unfinished" : research.guide.providerFound?.found === false ? "provider_not_found" : finished !== "complete" ? finished : null;
  const domains = [...new Set([p.website, typed.provider.website, typed.provider.developerDocsUrl, typed.provider.developerConsoleUrl].map(providerDomain).filter((d): d is string => d !== null))];
  const tried = Promise.all([
    skip ? null : S.savedRegistration(domains).catch(() => null),
    skip ? { look: noLook(`Not opened, because ${REGISTRATION_REASONS[skip]}.`, typed.provider.developerConsoleUrl), image: null } : S.lookAtConsole(typed.provider.developerConsoleUrl),
  ]);

  // 4. Checker pass.
  const checkList = [...claims, composio.answer.claim];
  // From here every check can be skipped when the run's budget ends (see checkStep): the claims keep their labels.
  const checker = research.guide ? await checkStep("The second check", null, () => S.runChecker(ctx, checkList, requiredClaimIds(typed), p.name)) : null;

  // 4b. Correct claims the checker found only partly or not supported.
  let correctionCost = 0;
  const slots = slotsOf(typed);
  const repairInput = {
    passageFor: (c: Claim) => {
      const page = c.sourceUrl ? ctx.findPage(c.sourceUrl) : undefined;
      return page && c.quote ? findQuote(page.text, c.quote, 700).excerpt : c.evidence.excerpt;
    },
    pages: () => {
      const seenPages = new Set<string>();
      return [...ctx.pages.entries()]
        .filter(([, p]) => p.checkable && !seenPages.has(p.text) && seenPages.add(p.text))
        .map(([url, p]) => ({ url: p.finalUrl ?? url, text: p.text }));
    },
    slotFor: (c: Claim) => slots.get(c),
    ignore: [p.name],
    provider: p.name,
  };
  /** Claims taken out because a page read states the opposite (see lib/guide/references.ts, dropRemoved). */
  const removedClaims: Guide["removedClaims"] = [];
  if (checker) {
    const fix = await checkStep("The correction step", null, () => S.repairClaims(checkList, repairInput));
    if (fix) {
      removedClaims.push(...fix.removed.map((r) => ({ ...r, line: null })));
      if (fix.proven > 0) emit("verify", `Correction step: ${fix.proven} split-off details were found on a page read after all`);
      correctionCost = fix.costUsd;
      if (fix.problem) emit("warning", `Correction step problem: ${fix.problem}`);
      if (fix.corrected > 0) emit("verify", `Repaired ${fix.corrected} claims: ${fix.betterQuote} got a better quote, ${fix.split} were split, ${fix.unverified + fix.setUnknown} were marked unverified or unknown`, { data: { corrected: fix.corrected } });
    }
  }

  stopForLogin();
  // 4b2. The guide text against the final claims its numbers point to. It starts now and is awaited below, so a failure
  // is handled here, where the promise is made, and is looked at when it is awaited.
  const textCheck = research.guide && !checksSkipped ? S.checkText(typed).then((r) => ({ r }), (e: unknown) => ({ e })) : null;

  // 4c. Answers follow the final claims: a yes or no the claim no longer supports becomes unknown.
  let answerCost = 0;
  const answerHolder: { facts: Guide["facts"]; answerDowngrades?: Record<string, string>; answerWeak?: Record<string, string> } = { facts: typed.facts };
  if (research.guide) {
    const a = await checkStep("The answer check", null, () => S.checkAnswers(answerHolder, claimTexts([...checkList, ...Object.values(typed.facts).map((f) => f.claim)])));
    if (a) {
      answerCost = a.costUsd;
      if (a.problem) emit("warning", `Answer check problem: ${a.problem}`);
      if (a.downgraded.length > 0) emit("verify", `Answer check: ${a.downgraded.length} answers set to unknown because their claim does not support them (${a.downgraded.join(", ")}); ${a.weak} kept as probable`);
      else emit("verify", `Answer check: no answer was set to unknown; ${a.weak} kept as probable`);
    }
  }

  let textCost = 0;
  if (textCheck) {
    const t = await checkStep("The text check", null, async () => {
      const res = await textCheck;
      if ("e" in res) throw res.e;
      return res.r;
    });
    if (t) {
      textCost = t.costUsd;
      Object.assign(typed, { ...t.guide, facts: typed.facts });
      claims.push(...t.added);
      if (t.problem) emit("warning", `Text check problem: ${t.problem}`);
      emit("verify", `Text check: ${t.checked} statements checked against the claims their numbers point to; ${t.added.length} say something no claim proves and got an unverified mark`);
      // What the text check found unproven is unverified only when no page read proves it.
      const proof = await checkStep("The proof search", null, () => proveClaims(t.added, repairInput));
      if (proof) {
        textCost += proof.costUsd;
        if (proof.problem) emit("warning", `Proof search problem: ${proof.problem}`);
        emit("verify", `Proof search: of ${t.added.length} unproven statements, ${proof.proven} were found on a page read and ${proof.contradicted} are stated the other way round by one`);
      }
    }
  }

  // 4b3. A claim a page read states the opposite of leaves the guide: its lines are rewritten without it, and it goes
  // to the list of removed claims with that page's passage.
  if (claims.some((c) => c.removed)) {
    const rw = await checkStep("Rewriting lines with removed claims", null, () => rewriteRemoved(typed));
    if (rw) {
      textCost += rw.costUsd;
      if (rw.problem) emit("warning", `Rewrite problem: ${rw.problem}`);
      Object.assign(typed, { ...rw.guide, facts: typed.facts });
    }
    const dropped = dropRemoved(typed, rw?.lines);
    Object.assign(typed, { ...dropped.guide, facts: typed.facts, beforeYouStart: dropped.guide.beforeYouStart.filter((b) => b.trim()) });
    removedClaims.push(...dropped.removed);
    emit("verify", `Removed ${dropped.removed.length} claims that a page read states the opposite of; ${rw?.rewritten ?? 0} lines of the guide were rewritten without them`);
  }

  stopForLogin();
  // 4d. The provider's real logo, from the icons its own website declares. Code only, no model.
  // The early fetch writes the same file, so it must be over before this one starts.
  if (earlyLogo) await earlyLogo;
  const logo =
    byCode || (research.guide && research.guide.providerFound?.found !== false)
      ? await S.fetchLogo(record.slug, [typed.provider.website, typed.provider.developerDocsUrl, typed.provider.developerConsoleUrl])
      : null;
  emit("status", logo ? `Logo saved from ${logo.sourceUrl}` : "No logo found on the provider's website");
  if (logo) emit("logo", `Logo saved from ${logo.sourceUrl}`, { data: logoEventData(record.slug, logo, false) });

  // 4e. The look at the console, and the registration result saved by an earlier run (the walkthrough may replace it).
  const [savedReg, seen] = await tried;
  let registration: RegistrationCheck | null = skip ? withoutRequest("not_checked", skip) : savedReg;
  const consoleLook = await saveScreenshot(record.slug, seen.look, seen.image).catch((e) => {
    emit("warning", `Could not save the screenshot of the developer console: ${String(e)}`);
    return seen.look;
  });
  emit("endpoint", consoleLine(consoleLook), consoleLook.url ? { url: consoleLook.url } : undefined);

  // A wait part's date counts only as far as its claim's quotes show it.
  for (const t of [typed.time.ownAccount, typed.time.outsideUsers])
    for (const part of t.waitParts ?? []) {
      const date = provenDate(part.sourceDate, [part.claim.quote, part.claim.extraQuote?.quote]);
      if (date !== part.sourceDate) emit("warning", `Date check: "${part.sourceDate}" is not in the quote of "${part.claim.text.slice(0, 80)}"; kept ${date ?? "no date"}.`);
      part.sourceDate = date;
    }
  for (const f of research.guide ? checkTiming(typed) : []) emit("warning", `Time check: ${f}`);
  for (const f of research.guide ? costCaseProblems(typed.cost) : []) emit("warning", `Cost check: ${f}`);

  // 5. Difficulty from facts.
  const difficulty = computeDifficulty(factInputsOf(answerHolder));

  const allClaims = [...claims.filter((c) => !c.removed), composio.answer.claim];
  const byLabel = { tested_by_person: 0, quote_confirmed: 0, endpoint_checked: 0, source_cited: 0, unverified: 0 };
  for (const c of allClaims) byLabel[c.evidence.label]++;

  const status: Guide["status"] = byCode ? "no_oauth" : !research.guide ? "incomplete" : finished;
  const guide: Guide = {
    schemaVersion: 1,
    slug: record.slug,
    input: p.typed,
    status,
    outcome: "guide",
    providerFound: byCode ? written.providerFound : research.guide?.providerFound,
    answerDowngrades: answerHolder.answerDowngrades,
    answerWeak: answerHolder.answerWeak,
    incompleteReason: research.guide || byCode ? null : research.problem,
    generatedAt: new Date().toISOString(),
    runId: record.runId,
    provider: typed.provider,
    summary: typed.summary,
    overview: typed.overview ?? null,
    oauth: typed.oauth,
    facts: typed.facts,
    stages: typed.stages,
    time: typed.time,
    steps: typed.steps,
    beforeYouStart: typed.beforeYouStart ?? [],
    timeNotes: typed.timeNotes ?? null,
    costNotes: typed.costNotes ?? null,
    // New runs write the alternate methods, never the older Other ways section.
    otherWays: null,
    alternateMethods: typed.alternateMethods ?? [],
    cost: typed.cost ?? null,
    timing: typed.timing ?? null,
    timingFlags: research.guide ? checkTiming(typed) : [],
    overallDifficulty: typed.overallDifficulty ?? null,
    difficultyLines: typed.difficultyLines ?? [],
    parts: typed.parts ?? [],
    textClaims: typed.textClaims ?? [],
    blockers: typed.blockers,
    scopes: typed.scopes,
    contacts: typed.contacts ?? [],
    couldNotVerify: typed.couldNotVerify,
    logo,
    composio: { ...composio.answer, redirectUri: composio.redirectUri, relatedToolkits: composio.relatedToolkits },
    difficulty,
    verification: {
      totalClaims: allClaims.length,
      byLabel,
      pageNotCheckable: allClaims.filter((c) => c.evidence.reason === "page_not_checkable").length,
      checker: (({ costUsd: _cost, ...rest }) => rest)(summarizeChecks(checkList, [checker?.error, checksSkipped ? CHECKS_SKIPPED_MSG : null].filter(Boolean).join(" ") || null)),
    },
    flaggedClaimIds: claims.filter((c) => c.check?.verdict === "not_supported" && c.originalText === undefined).map((c) => c.id),
    removedClaims,
    endpointChecks: ctx.endpointChecks,
    registration,
    consoleLook,
    searched: byCode && search ? searchedOf(search.store) : undefined,
    pagesRead: ctx.pageReads,
    run: {
      model: RESEARCH_MODEL,
      costUsd: research.costUsd === null ? null : Math.round((research.costUsd + (search?.costUsd ?? 0) + (checker?.costUsd ?? 0) + correctionCost + answerCost + textCost) * 10000) / 10000,
      durationMs: Date.now() - started,
      turns: research.turns === null ? null : research.turns + (search?.turns ?? 0),
      stopReason: research.stopReason,
    },
  };
  guide.outcome = deriveOutcome(guide);

  // 6. The walkthrough: our agent tries the finished guide with no account (only when switched on). Never fails the run.
  // A guide whose OAuth answer is unknown has no steps: it is tried only when it has an alternate method, since the
  // walkthrough agent tries only the methods it is given.
  const triable = status === "complete" || (status === "oauth_unknown" && (guide.alternateMethods ?? []).length > 0);
  if (S.walkthrough && triable && guide.outcome === "guide") {
    // The checked guide is saved first, so its page and its link work while the walkthrough agent tries it; the run
    // page says "Guide is ready" at this moment (Aryan, 12 December 2026). It is saved again with the walkthrough below.
    // A run given up on before this point saves nothing, as below.
    const meterBefore = currentMeter();
    if (!(meterBefore?.abandoned && meterBefore.fatal)) await S.saveGuide(guide);
    const w = await S.walkthrough(guide, record.runId, emit, started);
    if (w) {
      guide.walkthrough = w.walkthrough;
      // Where code stopped the sign-up agent: the guide step of the stage it was in.
      const wk = guide.walkthrough;
      if (wk?.signUp && wk.signUp.stoppedAtStep === undefined) wk.signUp = { ...wk.signUp, stoppedAtStep: signUpStoppedAtStep(wk, guide.steps) };
      if (guide.run.costUsd !== null) guide.run.costUsd = Math.round((guide.run.costUsd + w.costUsd) * 10000) / 10000;
      // The walkthrough agent's registration request, when it sent one, or what it found without one.
      if (w.registration) registration = w.registration;
    }
  }
  // Creating an app by code: the walkthrough's result, else the saved one, else why no request was sent.
  {
    const r = registration ?? withoutRequest("not_checked", "no_walkthrough");
    const composioToolkit = r.result === "allowed" && !r.composioToolkit ? await selfRegisteringToolkit(composio.relatedToolkits).catch(() => undefined) : undefined;
    guide.registration = composioToolkit ? { ...r, composioToolkit } : r;
    emit("endpoint", registrationLine(guide.registration), guide.registration.endpoint ? { url: guide.registration.endpoint } : undefined);
  }
  const previous = status === "incomplete" ? await S.readGuide(record.slug) : null;
  if (previous && previous.status !== "incomplete") {
    emit("warning", "This run did not finish, so the earlier complete guide was kept.");
    return previous;
  }
  // A run that was given up on (time limit) saves nothing, even when its work finishes late.
  const meterNow = currentMeter();
  if (meterNow?.abandoned && meterNow.fatal) throw meterNow.fatal;
  await S.saveGuide(guide);
  return guide;
}

function logoEventData(slug: string, logo: SavedLogo, early: boolean): LogoEventData {
  // The version stops the browser from showing the early logo after the final one replaced the file.
  return { url: `/api/logos/${slug}?v=${Date.now().toString(36)}`, sourceUrl: logo.sourceUrl, early };
}

/** Shape used when the agent stopped without an answer: everything unknown, nothing invented. */
/**
 * What the provider's own website says it is, in its own words: the description its home page declares for search
 * engines and link previews, else the page's title. Code only, from pages the searchers read. Null when none.
 */
export function siteDescription(ctx: Pick<RunContext, "pages">, domains: string[]): string | null {
  const own = (u: string | null) => {
    try {
      const host = new URL(u ?? "").hostname.toLowerCase();
      return domains.some((d) => host === d || host.endsWith(`.${d}`));
    } catch {
      return false;
    }
  };
  const pages = [...ctx.pages.values()].filter((pg) => pg.checkable && (own(pg.finalUrl) || own(pg.url)));
  // The home page first: its description is about the whole site.
  pages.sort((a, b) => new URL(a.finalUrl ?? a.url).pathname.length - new URL(b.finalUrl ?? b.url).pathname.length);
  const clean = (t: string) => t.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, " ").replace(/\s*\u2014\s*/g, ", ").trim();
  for (const pg of pages) {
    const meta = pg.raw?.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]*>/i)?.[0];
    const content = meta?.match(/content=["']([^"']+)["']/i)?.[1];
    if (content && clean(content).length > 10) return clean(content).slice(0, 200);
  }
  const title = pages[0]?.title ? clean(pages[0].title) : "";
  return title.length > 10 ? title.slice(0, 200) : null;
}

/** What the searchers looked for, for a page code wrote because they found nothing (Guide.searched). */
function searchedOf(store: FindingsStore): NonNullable<Guide["searched"]> {
  return [...store.closures.values()].map((c) => ({ question: QUESTION_LABELS[c.question], status: c.status, tried: c.verifiedTried, note: c.note }));
}

/**
 * The page code writes when the searchers found nothing (no writer, no checks). Every sentence is either a result of
 * code's own checks (the endpoint answers) or says that something was not found, so nothing needs a source.
 */
function foundNothingGuide(name: string, website: string | null, ctx: RunContext, description: string | null): WrittenGuide {
  const notFound = `No OAuth, API or MCP server for ${name} was found.`;
  const none: ClaimInput = { text: "No way to connect was found, so this does not apply.", sourceUrl: null, quote: null, endpointUrl: null };
  // Several searchers may check the same address: one claim per address.
  const checks = [...new Map(ctx.endpointChecks.map((e) => [e.url, e])).values()];
  const endpointClaims: ClaimInput[] = checks.map((e) => ({
    text: e.status === 404 ? "Answered 404: nothing is published at this address." : e.status !== null ? `Answered ${e.status}.` : `Did not answer: ${e.error ?? "no answer"}.`,
    sourceUrl: null,
    quote: null,
    endpointUrl: e.url,
  }));
  const est = { handsOn: { range: { min: null, max: null, unit: "hours" as const }, basis: "Does not apply: no way to connect was found." }, waitParts: [] };
  return {
    providerFound: { found: true, reason: `Pages of ${name}'s own website were read.` },
    provider: { name, website, developerDocsUrl: null, developerConsoleUrl: null },
    summary: `We found no OAuth, API or MCP server for ${name}.${description ? ` Its website describes it as: "${description}"` : ""}`,
    overview: null,
    oauth: { supported: "no", notes: notFound, claim: endpointClaims[0] ?? { ...none, text: notFound }, endpointClaims },
    facts: Object.fromEntries(FACT_KEYS.map((k) => [k, { answer: "unknown", claim: none }])) as WrittenGuide["facts"],
    stages: [],
    time: { ownAccount: est, outsideUsers: est },
    steps: [],
    beforeYouStart: [],
    timeNotes: null,
    costNotes: null,
    otherWays: null,
    alternateMethods: [],
    cost: null,
    timing: null,
    overallDifficulty: null,
    difficultyLines: [],
    parts: [],
    textClaims: [],
    blockers: [],
    scopes: [],
    couldNotVerify: [
      { question: `Whether ${name} gives access to partners on request`, whoToAsk: `${name}'s owners, through the contact details on its website`, whereToLook: website ?? `${name}'s website` },
    ],
  };
}

function emptyAgentGuide(name: string, consoleUrl: string | null): WrittenGuide {
  const none: ClaimInput = { text: "The research did not finish, so this is unknown.", sourceUrl: null, quote: null, endpointUrl: null };
  const est = {
    handsOn: { range: { min: null, max: null, unit: "hours" as const }, basis: "Unknown: the research did not finish." },
    waitParts: [],
  };
  return {
    providerFound: { found: true, reason: "The research did not finish, so this was not established." },
    provider: { name, website: null, developerDocsUrl: null, developerConsoleUrl: consoleUrl },
    summary: "The research agent stopped before it finished. Only the Composio check and the list of pages read are available.",
    overview: null,
    oauth: { supported: "unknown", notes: "", claim: none, endpointClaims: [] },
    facts: Object.fromEntries(FACT_KEYS.map((k) => [k, { answer: "unknown", claim: none }])) as WrittenGuide["facts"],
    stages: [],
    time: { ownAccount: est, outsideUsers: est },
    steps: [],
    beforeYouStart: [],
    timeNotes: null,
    costNotes: null,
    otherWays: null,
    alternateMethods: [],
    cost: null,
    timing: null,
    overallDifficulty: null,
    difficultyLines: [],
    parts: [],
    textClaims: [],
    blockers: [],
    scopes: [],
    couldNotVerify: [
      { question: "Everything in this guide", whoToAsk: "Run the guide again with refresh", whereToLook: "The provider's developer documentation" },
    ],
  };
}
