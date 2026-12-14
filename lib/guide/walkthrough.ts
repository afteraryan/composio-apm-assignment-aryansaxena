/**
 * The walkthrough: what our walkthrough agent saw when it tried a guide.
 * This file holds the saved shape and the checks done by code. lib/agent/walkthrough.ts runs the agent.
 *
 * Since 12 December 2026 one agent does the whole walkthrough, in one browser and one account: it checks the guide's
 * steps without an account, then signs up and does the rest of them (together the primary method, "primary" in code;
 * runs before 14 December 2026 called it "Sign up", and older ones checked the steps as a method "Browser"), then tries
 * every alternate method. All its calls are in signUp.calls (ids s1, s2...); a call for an alternate method names it;
 * walkthrough.calls is empty for these runs (older runs kept the look-only agent's calls there, ids t1, t2...).
 *
 * Each line answers two questions, kept apart on purpose:
 *  - reached: how far the try got (it opened, sign-in stopped it, the provider does not offer it...).
 *  - guide: does what was seen agree with the guide.
 * Mixing the two in one label ("blocked" for both "sign-in stopped us" and "not offered") was the main mistake of
 * the first version.
 */
import { z } from "zod";
import type { RegistrationCheck } from "./registration";
import { ExtraSchema } from "./extras";

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** The kinds of try that need no account. */
export const TRY_KINDS = {
  create_app_page: "Open the page where developers create apps, and see what a visitor who is not signed in gets.",
  create_by_code: "Ask the provider, by code, to create an app (sent once per provider, ever). Filled in by code, not by the agent.",
  allow_page: "Open the provider's \"Allow access\" (authorization) page with a made-up app ID, to see that the address is real and what error it gives.",
  sign_up_page: "Open the page where a developer gets an account, and see whether anyone can join or must contact sales.",
  guide_link: "Open a link the guide gives, and check that it works and shows what the guide says.",
  other_way: "Check a route under \"Other ways to connect\" (an MCP server, a toolkit, an API key page) as far as it goes without an account.",
} as const;
export type TryKind = keyof typeof TRY_KINDS;

/** How far a try got. All but the last two were tried. */
export const REACHED = {
  opened: "it opened with no account, and what it shows could be read",
  sign_in: "a sign-in page stopped it",
  bot_check: "a bot check stopped it",
  not_offered: "the provider does not offer this",
  refused: "the provider answered, and said no",
  no_answer: "nothing that came back settles it",
  broken: "the address failed, or showed an error or a page other than the one meant",
  needs_account: "not tried: it only works when signed in, or needs an earlier step that could not be done",
  provider_side: "not tried: the provider does it, for example a review",
} as const;
export type Reached = keyof typeof REACHED;
const TRIED: Reached[] = ["opened", "sign_in", "bot_check", "not_offered", "refused", "no_answer", "broken"];
export const wasTried = (r: Reached) => TRIED.includes(r);

/** Does what was seen agree with the guide. */
export const GUIDE_VS_SEEN = {
  matches: "what was seen agrees with the guide",
  differs: "what was seen contradicts the guide",
  adds: "something useful the guide does not say",
  cannot_tell: "what was seen does not settle it, or nothing was seen",
} as const;
export type GuideVsSeen = keyof typeof GUIDE_VS_SEEN;

const LineFields = {
  reached: z.enum(keys(REACHED)),
  guide: z.enum(keys(GUIDE_VS_SEEN)),
  whatWasTried: z.string(),
  whatHappened: z.string(),
  /** For differs and adds: what the guide should say instead, or add. Null otherwise. */
  difference: z.string().nullable(),
  /** Ids of the tool calls that show it, for example ["t3"]. */
  proof: z.array(z.string()),
};
export const StepLineSchema = z.object({ number: z.number().int(), title: z.string(), ...LineFields });
export const TryLineSchema = z.object({ kind: z.enum(keys(TRY_KINDS)), target: z.string(), ...LineFields });
export type StepLine = z.infer<typeof StepLineSchema>;
export type TryLine = z.infer<typeof TryLineSchema>;
export type Line = StepLine | TryLine;

/** One tool call the agent made, with what it returned. Every line's proof points here. */
export const LoggedCallSchema = z.object({
  id: z.string(),
  /** When the call started. at is when it finished. Missing before 12 December 2026. */
  startedAt: z.string().optional(),
  at: z.string(),
  tool: z.string(),
  input: z.record(z.string(), z.unknown()),
  /** What the tool returned to the agent, shortened. */
  output: z.string(),
  /** For look_at_page, and the one agent's navigate: what code decided the page showed (opened, sign_in, bot_check, failed, unclear). */
  verdict: z.string().optional(),
  /** File name of the screenshot, in the walkthrough's folder. */
  screenshot: z.string().optional(),
  /** The short name of the method this call belongs to, given by the agent (see playerOf). */
  method: z.string().optional(),
  /** Sign-up actions: the page once it settled after the action ("s5-after.jpg"); screenshot is then the page just before it, with a pointer drawn where the agent acted. */
  after: z.string().optional(),
  /** Sign-up actions: where the agent clicked or typed, in page pixels of a 1280 by 860 window. */
  point: z.object({ x: z.number(), y: z.number() }).optional(),
  /** Set by code, never by the agent: this call's screenshot is evidence of a key moment (KEY_LABELS in lib/agent/key-moments.ts). */
  key: z.string().optional(),
  /** Sign-up actions: the guide step this action worked on, as the agent named it and code accepted (stepLabelOk in lib/agent/key-moments.ts). */
  step: z.number().optional(),
  /** Sign-up actions: the part of the setup this action worked on, in the agent's own words, when code kept it (stageLabelOk). */
  stage: z.string().optional(),
});
export type LoggedCall = z.infer<typeof LoggedCallSchema>;

/** A problem code found in the agent's report. Lines with a problem must not change the guide. */
export type Problem = { where: string; what: string };

/** Every check code does on a report. Pure: the same report and calls always give the same problems. */
/** everyStep: the report must have a line for every step (reports before 13 December 2026); later ones list only some. */
export function checkReport(steps: StepLine[], tries: TryLine[], calls: LoggedCall[], stepCount: number, everyStep = true): Problem[] {
  const problems: Problem[] = [];
  const byId = new Map(calls.map((c) => [c.id, c]));
  const numbers = steps.map((s) => s.number);
  if (everyStep) for (let n = 1; n <= stepCount; n++) if (!numbers.includes(n)) problems.push({ where: `step ${n}`, what: "The report leaves this step out." });
  for (const n of numbers) if (n < 1 || n > stepCount || numbers.indexOf(n) !== numbers.lastIndexOf(n)) problems.push({ where: `step ${n}`, what: "No such step, or reported twice." });

  const lines: [string, Line][] = [...steps.map((s) => [`step ${s.number}`, s] as [string, Line]), ...tries.map((t) => [`${t.kind} ${t.target}`, t] as [string, Line])];
  for (const [where, l] of lines) {
    const say = (what: string) => problems.push({ where, what });
    const proof = l.proof.map((id) => byId.get(id));
    if (proof.some((c) => !c)) say(`Proof points to a tool call that does not exist: ${l.proof.filter((id) => !byId.has(id)).join(", ")}.`);
    if (wasTried(l.reached) && l.proof.length === 0) say(`Says "${l.reached}" with no proof.`);
    if ((l.guide === "differs" || l.guide === "adds") && !l.difference?.trim()) say(`Says the guide ${l.guide === "differs" ? "is wrong" : "misses something"}, but not what.`);
    if (l.guide === "matches" && l.difference?.trim()) say("Says the guide is right, and also gives a difference.");
    if (!wasTried(l.reached) && l.guide === "differs") say("Says the guide is wrong about something it did not try.");


    // A sign-up form looks like a sign-in form to code (an email and a password field), so code's verdict is not used there.
    if ("kind" in l && l.kind === "sign_up_page") continue;
    // Code's verdict on a page it opened: look_at_page in older runs, navigate in the one agent's runs.
    const looks = proof.filter((c): c is LoggedCall => !!c && !!c.verdict);
    if ((l.reached === "sign_in" || l.reached === "bot_check") && looks.length && !looks.some((c) => c.verdict === l.reached || c.verdict === "unclear"))
      say(`Says "${l.reached}", but code saw ${looks.map((c) => `${c.id}: ${c.verdict}`).join(", ")}.`);
    const allStopped = proof.length > 0 && proof.every((c) => !!c && !!c.verdict && (c.verdict === "sign_in" || c.verdict === "bot_check" || c.verdict === "blocked"));
    if (l.reached === "opened" && allStopped) say(`Says it opened, but code saw ${looks.map((c) => `${c.id}: ${c.verdict}`).join(", ")}.`);
  }
  return problems;
}

/** The create-by-code line, written by code from the saved registration result, never by the agent. */
export function createByCodeLine(r: RegistrationCheck, callId: string | null): TryLine {
  const proof = callId ? [callId] : [];
  const target = r.endpoint ?? r.metadataUrl ?? "the provider's settings addresses";
  const base = { kind: "create_by_code" as const, target, whatWasTried: "Our code asked the provider to create an app, with no account (open registration). It asks each provider once, ever.", difference: null, proof };
  const mcp = r.mcpOnly ? " It is for the provider's MCP server only, not its normal API." : "";
  switch (r.result) {
    case "allowed":
      return { ...base, reached: "opened", guide: "adds", whatHappened: `The provider created an app and returned a client ID.${mcp}`, difference: `An app can be created by code, with no account${r.mcpOnly ? ", for the MCP server only" : ""}.` };
    case "refused":
      return { ...base, reached: "refused", guide: "cannot_tell", whatHappened: `The provider publishes a registration address, but refused our request${r.status ? ` (HTTP ${r.status})` : ""}${r.message ? `: "${r.message}"` : ""}.${mcp}` };
    case "not_offered":
      return { ...base, reached: "not_offered", guide: "cannot_tell", whatHappened: "The provider's settings addresses answered, and none names a registration address." };
    case "no_clear_answer":
      return { ...base, reached: "no_answer", guide: "cannot_tell", whatHappened: "Nothing that came back settles whether an app can be created by code." };
    case "not_checked":
      return { ...base, reached: "needs_account", guide: "cannot_tell", whatHappened: "No request was sent." };
  }
}

/** Why a person is needed, decided by code (same as lib/agent/signup-rules.ts). Shown as "Needs a person: ...". */
export const PERSON_REASONS = {
  human_check: "a human check (a CAPTCHA or bot check)",
  phone: "a phone number",
  card: "card or billing details",
  file_upload: "a document upload",
  site_blocked: "a normal browser (the site blocked our automated browser)",
} as const;

/** The label for a way that code's verdict on a page stopped. */
const STOPPED_LABEL = { sign_in: "Blocked: sign-in", bot_check: "Blocked: human check", blocked: "Blocked: the site blocked our browser" } as const;

/** How the sign-up try ended, decided by code. */
export const SIGN_UP_OUTCOMES = {
  app_created: "our agent created an account and registered an OAuth app",
  account_created: "our agent created an account",
  needs_person: "a person is needed (see the reason)",
  email_refused: "the site refused our test email address",
  blocked: "the site itself stopped our agent (see the label)",
  stuck: "our agent could not go on, for another reason",
  failed: "the try itself broke",
} as const;

const StopSchema = z.object({ reason: z.enum(keys(PERSON_REASONS)), text: z.string() });

export const SignUpSchema = z.object({
  startUrl: z.string(),
  outcome: z.enum(keys(SIGN_UP_OUTCOMES)),
  /** Set when code stopped the agent on the primary method because a person is needed. */
  stop: StopSchema.nullable(),
  /**
   * Set by code: the first stop on each way code closed, by the way's name as on its calls ("primary" is the primary
   * method, the same as stop). A stop closes only its own way; the agent goes on with the others. Missing before 12 December 2026.
   */
  wayStops: z.record(z.string(), StopSchema).optional(),
  /** Set by code: the listed other ways the agent never acted on, each with why ("the time ran out"). Missing before 12 December 2026. */
  notTried: z.array(z.object({ name: z.string(), reason: z.string() })).optional(),
  /** Set by code: the methods code closed because their share of the walkthrough's time ran out, by name. Missing before the one agent. */
  timeUp: z.array(z.string()).optional(),
  /** The agent's own tag for how the try ended, at most 40 characters ("as seen by our agent"). Missing before 12 December 2026. */
  label: z.string().nullable().optional(),
  /** The agent's own summary. */
  summary: z.string().nullable(),
  emailsReceived: z.number(),
  emailLinksOpened: z.number(),
  finalUrl: z.string().nullable(),
  costUsd: z.number().nullable(),
  failure: z.string().nullable(),
  /** Set by code: the call whose page first showed the app's client ID with its value. Null when none did. */
  appCreatedAt: z.string().nullable().optional(),
  /** The outcome the agent reported, kept only when code's finding replaced it. */
  agentOutcome: z.string().optional(),
  /** Set by code: the guide step where code stopped the agent (the step of the stage it was in). Null when it was not stopped. */
  stoppedAtStep: z.number().nullable().optional(),
  /** Ids like "s3"; each screenshot is "s3.jpg" next to the walkthrough's own. */
  calls: z.array(LoggedCallSchema),
});
export type SignUp = z.infer<typeof SignUpSchema>;

/**
 * The outcome by code. An account counts as created only when the agent says so, code stopped nothing, and the last
 * page is neither a sign-up nor a sign-in page.
 */
export function signUpOutcome(r: { stop: unknown; failure: string | null; agentOutcome: string | null; finalUrl: string | null; startUrl: string }): keyof typeof SIGN_UP_OUTCOMES {
  if (r.stop) return "needs_person";
  if (!r.agentOutcome) return "failed";
  if (r.agentOutcome === "needs_person") return "needs_person";
  if (r.agentOutcome === "blocked_by_site") return "blocked";
  if (r.agentOutcome === "email_refused") return "email_refused";
  // An app the agent registered: code confirms it in the browser agent (appCreatedAt), so it is not second-guessed here.
  if (r.agentOutcome === "app_created") return "app_created";
  // The agent's own word for an account stands: code no longer second-guesses it from the last page's address.
  if (r.agentOutcome === "account_created") return "account_created";
  return "stuck";
}

/** How a method went, as the walkthrough agent reports it after trying it. Code's own facts come first on the pages (methodsView). */
export const AGENT_METHOD_STATUSES = {
  worked: "the method gave what it promises: an app, a key, a token or a connection",
  blocked: "something stopped it: a person, a review, payment, a phone, the provider's refusal, or it is not offered",
  not_tried: "the agent did not try it, or could not finish it here",
} as const;
export const AgentMethodResultSchema = z.object({
  /**
   * The method's name, set by code from the number the agent gave (14 December 2026 on): "primary" for the guide's own
   * steps, else the alternate method's name as listed. Older runs kept the agent's own words (primaryName reads them).
   */
  name: z.string(),
  /** Why it worked, stopped, or was not tried, in one or two plain sentences. */
  reason: z.string(),
  status: z.enum(keys(AGENT_METHOD_STATUSES)),
  /** What the agent found by trying it, each with its own label and type (lib/guide/extras.ts). */
  extras: z.array(ExtraSchema).default([]),
  /** Ids of the calls that show it. */
  proof: z.array(z.string()),
});
export type AgentMethodResult = z.infer<typeof AgentMethodResultSchema>;

export const WalkthroughSchema = z.object({
  slug: z.string(),
  provider: z.string(),
  startedAt: z.string(),
  durationMs: z.number(),
  model: z.string(),
  costUsd: z.number().nullable(),
  /** Why the run did not finish cleanly. Null when it did. */
  failure: z.string().nullable(),
  /** The agent's own summary, three to five plain sentences. */
  summary: z.string().nullable(),
  steps: z.array(StepLineSchema),
  tries: z.array(TryLineSchema),
  /** The sign-up try with our test email address (Gmail), before the walkthrough. Missing in walkthroughs before 11 December 2026. */
  signUp: SignUpSchema.optional(),
  /** The agent's own result for each method it was given or found, kept apart from what the docs say (guide.alternateMethods). Missing before the one agent. */
  methodResults: z.array(AgentMethodResultSchema).optional(),
  /**
   * The agent's own report on the primary method's part without signing in: finished with no account, or the step that
   * needed one and what its page asked for. Missing before 13 December 2026, when the report had a line for every step.
   */
  primaryWithoutSigningIn: z
    .object({ finished: z.boolean(), accountStep: z.number().int().nullable(), pageNote: z.string().nullable().optional(), pageAsked: z.enum(["sign_in", "refused", "bot_check", "no_sign_in"]).nullable(), proof: z.array(z.string()) })
    .optional(),
  /**
   * The agent's differences from the guide, each with its step (null for none) and proof. Missing before 13 December
   * 2026; method (the method's number, 1 the guide's own steps) from the evening of 13 December 2026.
   */
  differences: z.array(z.object({ method: z.number().int().optional(), step: z.number().int().nullable(), difference: z.string(), proof: z.array(z.string()) })).optional(),
  /** The first step where the walkthrough could go no further, decided by code. Null when it never stopped. */
  stoppedAtStep: z.number().nullable(),
  /** Problems code found in the agent's report. */
  problems: z.array(z.object({ where: z.string(), what: z.string() })),
  calls: z.array(LoggedCallSchema),
  /** One video for each method that had a browser, made from the same frames as the live view. Served at /api/walkthrough/<slug>/<file>. */
  videos: z
    .array(
      z.object({
        method: z.string(),
        file: z.string(),
        durationMs: z.number(),
        bytes: z.number(),
        /** The key moments of this method (calls with a key), with where they are in the video and the guide step each proves. */
        moments: z.array(z.object({ callId: z.string(), key: z.string(), atMs: z.number(), step: z.number().nullable() })).default([]),
      }),
    )
    .optional(),
  /** For each guide step our agent reached, the real screen to show under it, chosen by code (see stepShots). */
  stepShots: z.array(z.object({ step: z.number(), callId: z.string(), screenshot: z.string(), method: z.string(), atMs: z.number().nullable() })).optional(),
  /**
   * What our agent actually did, in its own order and words: one entry per stage it named (see stagesOf). step is the
   * guide step the stage matches, or null when the guide has no step for it (a gap in the guide).
   */
  stages: z
    .array(z.object({ name: z.string(), step: z.number().nullable(), callIds: z.array(z.string()), screenshot: z.string().nullable(), method: z.string(), atMs: z.number().nullable() }))
    .optional(),
});
export type Walkthrough = z.infer<typeof WalkthroughSchema>;

/** The step where code stopped the sign-up agent: the step of the stage the stopping action belongs to, else the account step. Null when it was not stopped. */
export function signUpStoppedAtStep(w: Pick<Walkthrough, "signUp" | "stages">, steps: { title: string; role?: string | null }[]): number | null {
  const s = w.signUp;
  if (!s?.stop && s?.outcome !== "needs_person" && s?.outcome !== "blocked") return null;
  // The primary method's stop: other ways have their own marks (one per way).
  const stopCall = s.calls.find((c) => c.key === "A person is needed here" && playerOf(c) === PLAYERS.primary) ?? s.calls.at(-1);
  const name = stopCall?.stage?.trim().toLowerCase().replace(/\s+/g, " ");
  const stage = name ? (w.stages ?? []).find((x) => x.name.toLowerCase() === name) : undefined;
  return stage?.step ?? accountStep(steps);
}

/**
 * What our agent did, stage by stage, in the order it first worked on each. A stage matches a guide step when one of
 * its key moments proves that step (as in videoMoments), else when code accepted the same guide step for most of its
 * actions; otherwise step is null: the guide has no step for it. The screenshot is the settled page after the stage's
 * last action, with its moment in the method's video.
 */
export function stagesOf(
  calls: Pick<LoggedCall, "id" | "at" | "stage" | "step" | "key" | "screenshot" | "after">[],
  method: string,
  video: { startedAtMs: number; durationMs: number } | null,
  steps: { title: string; role?: string | null }[],
): { name: string; step: number | null; callIds: string[]; screenshot: string | null; method: string; atMs: number | null }[] {
  const groups = new Map<string, typeof calls>();
  const display = new Map<string, string>();
  for (const c of calls) {
    if (!c.stage) continue;
    const k = c.stage.trim().toLowerCase().replace(/\s+/g, " ");
    if (!groups.has(k)) display.set(k, c.stage.trim().replace(/\s+/g, " "));
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const proves = (key: string) => (key === "Account created" || key === "Email verified" ? accountStep(steps) : key === "App registered" ? createAppStep(steps) : null);
  return [...groups.entries()].map(([k, cs]) => {
    const byKey = cs.map((c) => (c.key ? proves(c.key) : null)).find((s) => s !== null) ?? null;
    const counts = new Map<number, number>();
    for (const c of cs) if (c.step !== undefined) counts.set(c.step, (counts.get(c.step) ?? 0) + 1);
    const most = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const byStep = most && most[1] * 2 > cs.length ? most[0] : null;
    const last = [...cs].reverse().find((c) => c.after ?? c.screenshot);
    return {
      name: display.get(k)!,
      step: byKey ?? byStep,
      callIds: cs.map((c) => c.id),
      screenshot: last ? (last.after ?? last.screenshot)! : null,
      method,
      atMs: video && last ? Math.max(0, Math.min(video.durationMs, Date.parse(last.at) - video.startedAtMs)) : null,
    };
  });
}

/**
 * What stopped the sign-up agent, in a few words, or null when nothing did: code's own reason when code stopped it,
 * else the agent's short label under its category.
 */
export function signUpEnding(s: { outcome: string; stop?: { reason: keyof typeof PERSON_REASONS } | null; label?: string | null }): string | null {
  const tag = s.label?.trim() || null;
  if (s.outcome === "needs_person") return `blocked: ${s.stop ? PERSON_REASONS[s.stop.reason].replace(/ \(.*\)$/, "") : (tag ?? "a person is needed")}`;
  if (s.outcome === "blocked") return `blocked: ${tag ?? "by the site"}`;
  if (s.outcome === "email_refused") return "blocked: test email refused";
  if (s.outcome === "stuck" || s.outcome === "failed") return tag ? `did not work: ${tag}` : null;
  return null;
}

/** The milestones of a sign-up try, in the order they come. */
export const MILESTONES = ["Email verified", "Account created", "App registered"] as const;
export type Milestone = (typeof MILESTONES)[number];

/**
 * Tools where the agent chose the address itself. A page it opened by address proves nothing about an account: a
 * public console page has no login form either (Gmail, 13 December 2026: a Cloud Console page opened after the email
 * code was marked "Account created", though sign-up failed at the terms step and no account was made).
 */
export const ADDRESS_TOOLS: readonly string[] = ["navigate", "read_doc"];

/**
 * Whether an "Account created" mark holds by today's rule: given on the primary method, after an action on the page
 * (a click, typing, an email link), not on a page the agent opened by address. Asana and Typeform, 13 December 2026:
 * a docs page read for another method got the mark.
 */
export function accountMarkHolds(c: Pick<LoggedCall, "tool" | "method"> & { key?: string }): boolean {
  return c.key === "Account created" && playerOf(c) === PLAYERS.primary && !ADDRESS_TOOLS.includes(c.tool);
}

/**
 * Re-judge a saved run's "Account created" marks by accountMarkHolds, once, on load (upgradeGuide in store.ts and the
 * run page's saved events), so every page reads the same facts. A mark that fails is removed. When the run's outcome
 * "account_created" came only from such a mark, it becomes what the agent's own report says of the primary method:
 * "blocked" when it was blocked, else "stuck". Changes the object it is given.
 */
export function upgradeAccountMarks(w: unknown): void {
  const x = w as {
    signUp?: { outcome?: unknown; appCreatedAt?: unknown; calls?: unknown };
    methodResults?: { name?: unknown; status?: unknown }[];
    videos?: { moments?: { callId?: unknown; key?: unknown }[] }[];
  } | null;
  const s = x && typeof x === "object" ? x.signUp : null;
  if (!s || typeof s !== "object" || !Array.isArray(s.calls)) return;
  const calls = s.calls as (Pick<LoggedCall, "tool" | "method"> & { key?: string })[];
  const removed = new Set<string>();
  for (const c of calls) {
    if (c && c.key === "Account created" && !accountMarkHolds(c)) {
      delete c.key;
      removed.add((c as { id?: string }).id ?? "");
    }
  }
  // The videos' key moments are copies of the marks: the same ones go.
  for (const v of x?.videos ?? []) if (v && Array.isArray(v.moments)) v.moments = v.moments.filter((m) => !(m?.key === "Account created" && removed.has(String(m.callId))));
  if (!removed.size || s.outcome !== "account_created" || s.appCreatedAt) return;
  if (calls.some((c) => c?.key === "Account created" || c?.key === "App registered")) return;
  const own = (x?.methodResults ?? []).find((r) => typeof r?.name === "string" && isPrimary(r.name));
  s.outcome = own?.status === "blocked" ? "blocked" : "stuck";
}

/**
 * What the sign-up agent reached, by code's own proof, kept apart from what stopped it (Aryan, 12 December 2026): the
 * milestones code marked on its calls. A registered app implies the account. Guides saved before the marks existed
 * fall back to their outcome.
 */
export function signUpReached(s: { outcome: string; appCreatedAt?: string | null; calls?: { key?: string }[] } | null | undefined): Set<Milestone> {
  const out = new Set<Milestone>();
  if (!s) return out;
  for (const c of s.calls ?? []) if (c.key && (MILESTONES as readonly string[]).includes(c.key)) out.add(c.key as Milestone);
  if (s.appCreatedAt || s.outcome === "app_created") out.add("App registered");
  if (s.outcome === "account_created") out.add("Account created");
  if (out.has("App registered")) out.add("Account created");
  return out;
}

/**
 * The screen to show under each guide step our agent reached: the settled page after the step's last accepted action
 * (its "after" screenshot, else its screenshot), with the moment in the method's video when there is one. Steps
 * never reached are left out, so they keep the docs' images.
 */
export function stepShots(
  calls: Pick<LoggedCall, "id" | "at" | "step" | "screenshot" | "after">[],
  method: string,
  video: { startedAtMs: number; durationMs: number } | null,
): { step: number; callId: string; screenshot: string; method: string; atMs: number | null }[] {
  const last = new Map<number, (typeof calls)[number]>();
  for (const c of calls) if (c.step !== undefined && (c.after ?? c.screenshot)) last.set(c.step, c);
  return [...last.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([step, c]) => ({ step, callId: c.id, screenshot: (c.after ?? c.screenshot)!, method, atMs: video ? Math.max(0, Math.min(video.durationMs, Date.parse(c.at) - video.startedAtMs)) : null }));
}
/**
 * Where each key moment of a method is in its video: the call's time minus the video's start, kept inside the video.
 * The step is the guide step the moment proves: the account step for "Account created" and "Email verified", the
 * create-the-app step for "App registered", none for the others.
 */
export function videoMoments(
  calls: Pick<LoggedCall, "id" | "at" | "key">[],
  video: { startedAtMs: number; durationMs: number },
  steps: { title: string; role?: string | null }[],
): { callId: string; key: string; atMs: number; step: number | null }[] {
  const stepOf = (key: string) => (key === "Account created" || key === "Email verified" ? accountStep(steps) : key === "App registered" ? createAppStep(steps) : null);
  return calls
    .filter((c): c is typeof c & { key: string } => !!c.key)
    .map((c) => ({ callId: c.id, key: c.key, atMs: Math.max(0, Math.min(video.durationMs, Date.parse(c.at) - video.startedAtMs)), step: stepOf(c.key) }));
}
/** A method's video file name, by its player name: "primary" gives "video-primary.mp4", "Browser" gives "video-browser.mp4". */
export const videoFile = (method: string) => `video-${method.toLowerCase().replace(/[^a-z0-9]/g, "")}.mp4`;

/** The agent's tries that only repeat the create-by-code result (their only proof is that call). Code's own line replaces them. */
export function withoutCreateByCodeEchoes(tries: TryLine[], callId: string | null): TryLine[] {
  return callId ? tries.filter((t) => !(t.proof.length > 0 && t.proof.every((id) => id === callId))) : tries;
}

/** The first step that the walkthrough could not get past, by code from the lines. */
export function stoppedAtStep(steps: StepLine[]): number | null {
  const s = [...steps].sort((a, b) => a.number - b.number).find((x) => x.reached === "sign_in" || x.reached === "bot_check" || x.reached === "needs_account");
  return s ? s.number : null;
}

const bare = (u: string) => u.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();

/** Number of the step that creates the provider's app (the writer's role create_app), or null. */
export function createAppStep(steps: { title: string; role?: string | null }[]): number | null {
  const i = steps.findIndex((s) => s.role === "create_app");
  return i >= 0 ? i + 1 : null;
}

/** How a step was done by our agent or our code, in plain words for the page. */
export type AgentDone = { step: number; how: string };

/**
 * The steps our agent or our code actually did, and that worked. Looking at a page never counts: something was done.
 * Today the only action that needs no account is creating the app by code, so this is the create-the-app step when the
 * provider created an app for its normal API. An app for the provider's MCP server only is a different app, so it does
 * not count for the guide's step. More actions (without sign-in) are added here when the agent can take them.
 */
export function agentVerifiedSteps(g: {
  steps: { title: string; role?: string | null }[];
  registration?: { result: string; mcpOnly: boolean; endpoint: string | null; method?: string | null } | null;
  walkthrough?: { signUp?: { outcome: string; appCreatedAt?: string | null; calls?: { key?: string }[] } } | null;
  provider?: { name: string } | null;
}): AgentDone[] {
  const out: AgentDone[] = [];
  // Our agent works in its own test account, so the words say that the developer still does the step in theirs.
  const own = g.provider?.name ? `your own ${g.provider.name} account` : "your own account";
  // What the agent reached, by code's proof, whatever stopped it afterwards.
  const reached = signUpReached(g.walkthrough?.signUp);
  const account = accountStep(g.steps);
  if (account && reached.has("Account created")) out.push({ step: account, how: `Our agent made its own test account, so this step can be done without help. You still use ${own}.` });
  const appStep = createAppStep(g.steps);
  if (appStep && reached.has("App registered")) out.push({ step: appStep, how: `Our agent did this step in its own test account, so it can be done without help. You still do it in ${own}.` });
  const r = g.registration;
  const step = createAppStep(g.steps);
  // Only a request for the guide's own route counts: one the agent made for an alternate method is that method's result.
  const forOwnRoute = !r?.method || isPrimary(r.method);
  if (step && r?.result === "allowed" && !r.mcpOnly && forOwnRoute && !reached.has("App registered")) out.push({ step, how: `Our code created an app with no account, through the provider's open registration address${r.endpoint ? ` (${r.endpoint})` : ""}.` });
  return out.sort((a, b) => a.step - b.step);
}

/** Number of the step that gets the developer an account at the provider (the writer's role account), or null. */
export function accountStep(steps: { title: string; role?: string | null }[]): number | null {
  const i = steps.findIndex((s) => s.role === "account");
  return i >= 0 ? i + 1 : null;
}

/**
 * The methods ("players") our checks try. Not a fixed list: the walkthrough agent names its own methods (a short name
 * on each call), and code names the two it runs itself. The page shows only the name, so names are short.
 */
export const PLAYERS = {
  /** Code's registration request, sent when the agent asks for it (register_app), or before the one agent by code alone. */
  create_by_code: "Create by code",
  /** The primary method: the guide's own steps, without an account and then with one. */
  primary: "primary",
  /** The guide's steps, checked without an account. */
  browser: "Browser",
} as const;
/**
 * The names older saved runs gave the primary method: "Sign up" (code, before 14 December 2026), "main" (the agent's
 * report before 13 December 2026) and "primary" (its report on 13 December 2026). Only names code or the report wrote
 * are read this way, never a call's method (an agent's look at a sign-up page there is "Sign-up page", methodName).
 */
const PRIMARY_NAMES = /^(?:sign ?up|main|primary)(?: method)?$/i;
/** Is this saved name the primary method? */
export const isPrimary = (name: string | null | undefined): boolean => !!name && PRIMARY_NAMES.test(name.trim());
/** A saved method name in today's words: the primary method's older names become PLAYERS.primary. */
export const primaryName = (name: string): string => (isPrimary(name) ? PLAYERS.primary : name);

/**
 * Rewrite the method names a saved walkthrough holds in today's words, once, on load (upgradeGuide in store.ts and the
 * run page's saved events), so the rest of the code compares names with ===. Changes the object it is given.
 */
export function upgradeMethodNames(w: unknown): void {
  const x = w as {
    methodResults?: { name?: unknown }[];
    videos?: { method?: unknown }[];
    stepShots?: { method?: unknown }[];
    stages?: { method?: unknown }[];
    signUp?: { wayStops?: Record<string, unknown>; timeUp?: unknown[]; notTried?: { name?: unknown }[] };
  } | null;
  if (!x || typeof x !== "object") return;
  const fix = (o: { name?: unknown } | { method?: unknown }, key: "name" | "method") => {
    const v = (o as Record<string, unknown>)[key];
    if (typeof v === "string") (o as Record<string, unknown>)[key] = primaryName(v);
  };
  for (const r of x.methodResults ?? []) if (r) fix(r, "name");
  for (const list of [x.videos, x.stepShots, x.stages]) for (const v of list ?? []) if (v) fix(v, "method");
  const s = x.signUp;
  if (!s || typeof s !== "object") return;
  if (s.wayStops) s.wayStops = Object.fromEntries(Object.entries(s.wayStops).map(([k, v]) => [primaryName(k), v]));
  if (Array.isArray(s.timeUp)) s.timeUp = s.timeUp.map((n) => (typeof n === "string" ? primaryName(n) : n));
  for (const n of s.notTried ?? []) if (n) fix(n, "name");
}

/**
 * What a method is called on the page. The primary method is the guide's own steps, with or without a sign-up:
 * Granola has none, and its card said "Sign up: did not work" (Aryan, 13 December 2026).
 */
export const methodTitle = (id: string): string => (id === PLAYERS.primary ? "The guide's steps" : id);
const methodKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Do two method names mean the same method: the same letters and digits, or one holds the other (at least 6 of them). */
export function sameMethod(a: string, b: string): boolean {
  const x = methodKey(a);
  const y = methodKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 6 && long.includes(short);
}
export type Player = string;
/** Sign-up steps have ids s1, s2...; the look-only walkthrough's have t1, t2... (both agents have a read_page tool). */
const isSignUpCall = (c: { id?: string; tool: string }) => (c.id ? /^s\d+$/.test(c.id) : ["look", "go_to", "click", "tick", "choose", "type", "check_inbox", "open_email_link"].includes(c.tool));
/**
 * A method name: trimmed, at most 80 characters, or null. The cap only stops a runaway name: a method the guide lists
 * keeps its whole name, so its calls, its result and its place in the lists all match (a 30-character cap once cut
 * "Install app and get OAuth token" and the method fell off the list). The names of code's own methods are kept for
 * them: an agent's look at a sign-up page in older runs becomes "Sign-up page", not the primary method.
 */
export const methodName = (m: unknown): string | null => {
  if (typeof m !== "string" || !m.trim()) return null;
  const name = m.trim().replace(/\s+/g, " ").slice(0, 80);
  const bare = name.toLowerCase().replace(/[^a-z]/g, "");
  if (bare === "signup") return "Sign-up page";
  if (bare === "createbycode") return "Create-by-code check";
  return name;
};
export const playerOf = (c: Pick<LoggedCall, "tool" | "method"> & { id?: string }): Player =>
  c.tool === "create_by_code_result" || c.tool === "register_app" ? PLAYERS.create_by_code : isSignUpCall(c) ? (methodName(c.method) ?? PLAYERS.primary) : (methodName(c.method) ?? PLAYERS.browser);

/**
 * data of a run event with kind "walkthrough" (proposed; not emitted by the guide run yet).
 *  - call: one tool call has finished. The screenshot, if any, is already saved.
 *  - done: the walkthrough has finished; `walkthrough` is the whole saved result, as on guide.walkthrough.
 *  - live: a method's browser can be watched now, as MJPEG at url (/api/walkthrough-live/<runId>).
 *  - live_end: that method's browser has closed; its video is being made.
 *  - video: the method's video is ready at url; video_failed: there will be none.
 */
export type WalkthroughEventData =
  | { type: "call"; player: Player; call: LoggedCall }
  | { type: "live"; method: Player; url: string }
  | { type: "live_end"; method: Player }
  | { type: "video"; method: Player; url: string; durationMs: number; bytes: number }
  | { type: "video_failed"; method: Player }
  | { type: "done"; walkthrough: Walkthrough };

/**
 * The result of one method, decided by code, for the method's header (Aryan, 11 December 2026). worked: green.
 * blocked: yellow, a company's defence stopped it (not a failure, not a success). neutral: grey (not offered, pages
 * checked). An app created for the MCP server only is a success of the method (Aryan, 11 December 2026). failed: red. Looking at pages never counts as worked.
 */
export type MethodStatus = { name: string; status: "worked" | "blocked" | "neutral" | "failed"; label: string };

/** The agent's own result for the primary method. */
export function primaryResult(results: { name: string; status: string }[] | null | undefined): { name: string; status: string } | null {
  return (results ?? []).find((r) => isPrimary(r.name)) ?? null;
}

/** Code's answer to its registration request as a method's result, or null when no request was sent. */
function registrationStatus(r: { result: string; mcpOnly: boolean }, name: string): MethodStatus | null {
  if (r.result === "not_checked") return null;
  return r.result === "allowed"
    ? r.mcpOnly
      ? { name, status: "worked", label: "Worked: MCP server only" }
      : { name, status: "worked", label: "App created" }
    : r.result === "refused"
      ? { name, status: "blocked", label: "Blocked: refused" }
      : r.result === "not_offered"
        ? { name, status: "neutral", label: "Not offered" }
        : { name, status: "neutral", label: "No clear answer" };
}

/** The primary method's label when it stopped where an account was needed, by what that page asked for. */
const ASKED_LABEL: Record<"sign_in" | "refused" | "bot_check" | "no_sign_in", string> = {
  sign_in: "Blocked: needs an account",
  refused: "Blocked: the site refused the sign-up",
  bot_check: "Blocked: human check",
  no_sign_in: "Blocked: no sign-in on the website",
};

/** A method code closed when its share of the time ran out, before it worked or was stopped. */
export const TIME_UP_LABEL = "Not finished: time ran out";

export function methodStatuses(g: {
  registration?: { result: string; mcpOnly: boolean; method?: string | null } | null;
  walkthrough?: (Pick<Walkthrough, "signUp" | "steps" | "tries" | "calls" | "stoppedAtStep"> & Partial<Pick<Walkthrough, "methodResults" | "primaryWithoutSigningIn">>) | null;
}): MethodStatus[] {
  const w = g.walkthrough;
  const out: MethodStatus[] = [];
  const s = w?.signUp;
  if (s) {
    // Two facts, kept apart: what the agent reached (code's proof) and what stopped it (code's reason when code
    // stopped it, else the agent's own label). The result line says both. Only the primary method's calls count here: what
    // another way reached is that way's own result, below.
    const main = s.calls.filter((c) => playerOf(c) === PLAYERS.primary);
    // Before 13 December 2026 the outcome was the agent's one word for the whole run: "app_created" when any method
    // registered an app. An app registered for another method is that method's result, not the sign-up's (Typeform,
    // 12 December 2026: sign-up refused, the MCP connector registered an app, and the Sign up card said "App registered").
    const elsewhere = !!g.registration?.method && !isPrimary(g.registration.method);
    const outcome = s.outcome === "app_created" && elsewhere && !(s.appCreatedAt && main.some((c) => c.id === s.appCreatedAt)) ? "stuck" : s.outcome;
    const reached = signUpReached({ ...s, outcome, calls: main, appCreatedAt: s.appCreatedAt && main.some((c) => c.id === s.appCreatedAt) ? s.appCreatedAt : null });
    const ending = signUpEnding({ ...s, outcome });
    const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
    const noAccountNeeded = !!w?.primaryWithoutSigningIn?.finished;
    // The agent's own result for the primary method. It decides when
    // code's facts say neither "registered" nor "account": a sign-up label never says "did not work" when the agent
    // reports the method worked (Granola, 12 December 2026: an app made by code, no sign-up page at all).
    const own = primaryResult(w?.methodResults);
    // Where the primary method needed an account and what its page asked for, from the agent's report (13 December 2026 on).
    const asked = w?.primaryWithoutSigningIn?.pageAsked ?? null;
    const askedLabel = !s.stop && asked ? ASKED_LABEL[asked] : null;
    const primary: MethodStatus =
      reached.has("App registered")
        ? { name: PLAYERS.primary, status: "worked", label: "App registered" }
        : noAccountNeeded && !reached.has("Account created")
          ? { name: PLAYERS.primary, status: "neutral", label: "Not needed: worked without signing in" }
        : reached.has("Account created")
          ? { name: PLAYERS.primary, status: "worked", label: ending ? `Account created, then ${ending}` : "Account created" }
          : outcome === "failed"
            ? // The try itself broke (our usage or time limit, an error): the site was not tested, so this is no failure of it.
              { name: PLAYERS.primary, status: "neutral", label: "Not tested" }
            : own?.status === "worked"
              ? { name: PLAYERS.primary, status: "worked", label: "Worked" }
              : outcome === "needs_person" || outcome === "blocked" || outcome === "email_refused" || own?.status === "blocked"
                ? { name: PLAYERS.primary, status: "blocked", label: askedLabel ?? cap((ending ?? "blocked").replace(/^did not work: /, "blocked: ")) }
                : { name: PLAYERS.primary, status: "failed", label: cap(ending ?? "did not work") };
    // A primary method that never acted (none of its own actions) is no failure: a guide with no steps of its own has
    // nothing to try there, so it gets no red "did not work" (Goibibo, 13 December 2026).
    if (!(primary.status === "failed" && main.length === 0 && !ending)) out.push(primary);
  }
  // Other ways the sign-up agent tried (each action names its way): each is its own method, judged by code.
  const routeCalls = new Map<string, LoggedCall[]>();
  for (const c of s?.calls ?? []) {
    const m = playerOf(c);
    if (m !== PLAYERS.primary && m !== PLAYERS.create_by_code) routeCalls.set(m, [...(routeCalls.get(m) ?? []), c]);
  }
  for (const [name, calls] of routeCalls) {
    // The one agent's check of the guide's steps without an account: judged by where it stopped, as the look-only agent was.
    if (name === PLAYERS.browser) {
      const stopped = calls.find((c) => c.verdict === "sign_in" || c.verdict === "bot_check" || c.verdict === "blocked");
      out.push(
        w?.stoppedAtStep
          ? { name, status: "blocked", label: `Blocked: sign-in at step ${w.stoppedAtStep}` }
          : stopped
            ? { name, status: "blocked", label: STOPPED_LABEL[stopped.verdict as keyof typeof STOPPED_LABEL] }
            : { name, status: "neutral", label: `Checked ${calls.length} ${calls.length === 1 ? "page" : "pages"}` },
      );
      continue;
    }
    if (s?.appCreatedAt && calls.some((c) => c.id === s.appCreatedAt)) out.push({ name, status: "worked", label: "App registered" });
    else if (calls.some((c) => c.key === "A person is needed here") || s?.wayStops?.[name]) out.push({ name, status: "blocked", label: "Blocked: a person is needed" });
    else if (s?.timeUp?.includes(name)) out.push({ name, status: "neutral", label: TIME_UP_LABEL });
    else {
      // The agent's own result for a method it acted on, the same as the guide page's box shows; "Tried N actions" only
      // when its report has none (Granola, 12 December 2026: "Blocked" on the page, "Tried 1 action" in the run).
      // Else code's answer to the registration it sent for this method, which is the method's own result too.
      const r = (w?.methodResults ?? []).find((x) => sameMethod(methodName(x.name) ?? x.name, name));
      const code = g.registration?.method && sameMethod(g.registration.method, name) ? registrationStatus(g.registration, name) : null;
      out.push(
        r?.status === "worked"
          ? { name, status: "worked", label: "Worked" }
          : r?.status === "blocked"
            ? { name, status: "blocked", label: "Blocked" }
            : r?.status === "not_tried"
              ? { name, status: "neutral", label: "Not tried" }
              : (code ?? { name, status: "neutral", label: `Tried ${calls.length} ${calls.length === 1 ? "action" : "actions"}` }),
      );
    }
  }
  // Every listed way gets a result: the ones the agent never acted on, with code's reason.
  for (const n of s?.notTried ?? []) if (!out.some((m) => m.name === n.name)) out.push({ name: n.name, status: "neutral", label: n.reason ? `Not tried: ${n.reason}` : "Not tried" });
  // Methods the agent reported on but never acted on: their result is the agent's own (its reason is on the guide page).
  for (const r of w?.methodResults ?? []) {
    const name = methodName(r.name);
    if (!name || isPrimary(name) || sameMethod(name, PLAYERS.browser) || out.some((m) => sameMethod(m.name, name))) continue;
    out.push(r.status === "worked" ? { name, status: "worked", label: "Worked" } : r.status === "blocked" ? { name, status: "blocked", label: "Blocked" } : { name, status: "neutral", label: "Not tried" });
  }
  const code = g.registration ? registrationStatus(g.registration, PLAYERS.create_by_code) : null;
  if (code) out.push(code);
  if (w) {
    const byMethod = new Map<string, LoggedCall[]>();
    for (const c of w.calls) {
      const m = playerOf(c);
      if (m === PLAYERS.create_by_code || c.tool === "new_route") continue;
      byMethod.set(m, [...(byMethod.get(m) ?? []), c]);
    }
    for (const [name, calls] of byMethod) {
      const stopped = calls.find((c) => c.verdict === "sign_in" || c.verdict === "bot_check" || c.verdict === "blocked");
      if (name === PLAYERS.browser && w.stoppedAtStep) out.push({ name, status: "blocked", label: `Blocked: sign-in at step ${w.stoppedAtStep}` });
      else if (stopped) out.push({ name, status: "blocked", label: STOPPED_LABEL[stopped.verdict as keyof typeof STOPPED_LABEL] });
      else out.push({ name, status: "neutral", label: `Checked ${calls.length} ${calls.length === 1 ? "page" : "pages"}` });
    }
  }
  return out;
}
