/**
 * The walkthrough (Aryan, 12 December 2026): ONE agent tries a finished guide, in one browser and one account, one
 * method after another. It checks the guide's steps without an account, does the main method (sign up, then register
 * the app in the provider's website), then tries every alternate method the writer listed and any it finds itself.
 * It names the method on every action, and reports a result for each. It changes nothing in the guide.
 *
 * The agent is the browser agent in walkthrough mode (lib/agent/browser-agent.ts), which keeps every safety rule:
 * public addresses only, no paying, a stop closes only its method, private values hidden and blurred, the browser
 * running as its own user on the server. Creating an app by code is one of its actions (register_app): code checks the
 * facts before anything is sent (lib/agent/registration.ts). Code gives each method a share of the time
 * (lib/agent/signup-rules.ts) and checks the report (lib/guide/walkthrough.ts).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import type { Guide } from "../guide/schema";
import { providerDomain, type RegistrationCheck } from "../guide/registration";
import { methodHints, type MethodHint } from "../guide/alternate-methods";
import { stripMarks } from "../guide/references";
import { GUIDE_VS_SEEN, REACHED, TRY_KINDS, checkReport, createByCodeLine, signUpOutcome, stoppedAtStep, withoutCreateByCodeEchoes, type SignUp, type Walkthrough } from "../guide/walkthrough";
import { runBrowserAgent } from "./browser-agent";
import { linksIn } from "./key-moments";
import { DEFAULT_REDIRECT } from "./registration";
import { MAIN_WORD, STEPS_WORD, waysNotTried, type NotTried } from "./signup-rules";
import { AGENT_KINDS } from "./walk-report";

export const WALKTHROUGH_MODEL = process.env.SIGNUP_MODEL ?? "sonnet";
/** About $2 for the whole walkthrough (Aryan, 12 December 2026), inside the server's $3.50 cap for a run. */
const MAX_USD = Number(process.env.WALKTHROUGH_MAX_USD ?? 2);
const MAX_MINUTES = Number(process.env.WALKTHROUGH_MAX_MINUTES ?? 20);

/** The guide as the walkthrough agent reads it: the steps, links and prerequisites, without the claims and evidence. */
export function guideForTrying(g: Guide): string {
  const lines = [
    `Provider: ${g.provider.name}`,
    `Website: ${g.provider.website ?? "unknown"}`,
    `Developer docs: ${g.provider.developerDocsUrl ?? "unknown"}`,
    `Developer console (where the guide says apps are created): ${g.provider.developerConsoleUrl ?? "the guide does not give one"}`,
    `OAuth notes: ${g.oauth.notes || "none"}`,
    `Composio: ${g.composio.answer}${g.composio.toolkitUrl ? ` (${g.composio.toolkitUrl})` : ""}`,
    "",
    "Prerequisites:",
    ...(g.beforeYouStart ?? []).map((b) => `- ${stripMarks(b)}`),
    "",
    "Steps:",
  ];
  g.steps.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.title}${s.condition ? ` (only if: ${s.condition})` : ""}`);
    if (s.url) lines.push(`   Address: ${s.url}`);
    for (const c of s.clicks ?? []) lines.push(`   - ${stripMarks(c.text)}${c.paste ? ` [paste: ${c.paste}]` : ""}`);
    if (s.details) lines.push(`   Details: ${stripMarks(s.details)}`);
    for (const a of s.actions ?? []) lines.push(`   ${a.who ? `(${a.who}) ` : ""}${stripMarks(a.text)}`);
    if (s.finishedWhen) lines.push(`   Finished when: ${stripMarks(s.finishedWhen)}`);
  });
  // Older guides have their "Other ways" section as Markdown; newer ones list their methods in the job.
  if (!g.alternateMethods && g.otherWays) lines.push("", "Other ways to connect, apart from OAuth:", stripMarks(g.otherWays));
  const endpoints = [...new Set(g.endpointChecks.map((e) => e.url))];
  if (endpoints.length) lines.push("", "Addresses the research already fetched:", ...endpoints.map((u) => `- ${u}`));
  return lines.join("\n");
}

const describe = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `     - ${k}: ${v}.`).join("\n");

/** The first part of the agent's instructions: the job, the methods and their order, how to report. The tools and safety rules follow it (lib/agent/browser-agent.ts). */
export function walkthroughJob(g: Guide, methods: MethodHint[], redirectUri: string): string {
  const p = g.provider.name;
  return `# Your job
You test an OAuth setup guide for ${p} by doing it. A developer will follow this guide so that their app can reach ${p} users' data through Composio. Your report tells them, for the guide's steps and for every method of connecting, what works, what stops, and where a person must take over. You report what happened; you change nothing in the guide.

# The methods
- ${MAIN_WORD}: the guide's own route. Get an account at ${p} (sign up with your email), then register an OAuth app in ${p}'s website with the redirect address ${redirectUri}. It has reached its goal when the page shows the new app's client ID. Never copy a client secret anywhere.
${methods.length ? methods.map((m) => `- ${m.name}: ${m.where || "no address given"}. ${m.description}${m.extras.length ? ` (${m.extras.join("; ")})` : ""}`).join("\n") : "- The guide lists no other method."}
You may also try a method you find yourself that is truly different from these. Give it a name of 1 to 4 words.

# Order
1. ${STEPS_WORD}: check the guide's own steps without an account, before you sign up. Open each step's address and links, and read what the documentation says about what the step tells the developer to do. Search the documentation for the guide's own words, and for words that would contradict it. Also check the provider's "Allow access" page with the client ID made-up-client-id-for-a-test and the redirect address above, and the page where a developer gets an account. Stop a step's check at a sign-in page: a later step that needs an account is not checked in this part.
2. ${MAIN_WORD}: do the main method.
3. Then each other method, in the order listed, then any you found. Try each the way it is meant to be used: in the browser, by reading its documentation and fetching its addresses, or by asking code to register an app at a registration address you found (register_app). Providers publish a registration address in their settings files at /.well-known/oauth-authorization-server and /.well-known/openid-configuration on their auth, api and main hosts, and some name one in their documentation. A method that needs an account uses the account you made in main. A method that needs something you cannot do here (run a command or a program, wait for a person or a review) is tried as far as you can, then reported with why.
Each action names its method: ${STEPS_WORD}, ${MAIN_WORD}, or the other method's name. Code gives each method a share of the time, and tells you when a method starts and when its time is up. When a method's time is up, go on with the next one.

# Your report
1. The main method: summary, stoppedAt, label, outcome and proof describe how main went.
2. methods: one entry for main and one for every other method, whether you tried it or not.
   - status, exactly one of these:
${describe({ worked: "the method gave what it promises: an app, a key, a token or a connection, as a page or code's answer showed", blocked: "you tried it, and something stopped it: a person, a review, payment, a phone, the provider's refusal, or the method is not offered", not_tried: "you did not try it, or could not get far enough to know; the reason says why" })}
   - reason: why, in one or two plain sentences, naming what you saw.
   - extras: what you found by trying it that a developer would weigh: what it really gave, what it really needed, how long it took. Each has a label, a type (text, number, yes_no, money, duration, link or list) and a value. Leave it empty when you found nothing more.
3. steps and tries: the check without an account. Every step of the guide gets a line, and every check from part 1 that is not a step gets a line under tries, with its kind: ${AGENT_KINDS.map((k) => `${k} (${TRY_KINDS[k]})`).join("; ")}. Each line gets two separate answers:
   - reached, how far the check got, exactly one of:
${describe(REACHED)}
     A page that asks for a workspace, an email to log in, or a password is sign_in. Only the page you were sent to counts: a link to sign up on a sign-in page is not a sign-up page. Trust code's verdict on a page you opened for sign_in and bot_check.
   - guide, does what you saw agree with the guide, exactly one of:
${describe(GUIDE_VS_SEEN)}
     For differs and adds, write the difference in one plain sentence. Read your own words back before you choose: if your whatHappened says the guide is right, the answer is matches.
4. Every line and every result points to the calls that show it (their ids). Never report something you did not see in a call's result.

# The guide
${guideForTrying(g)}`;
}

/** Watches one method's browser for the live view and its video: follow the page the agent is on, end when the method ends. */
export type Caster = { follow: (page: Page) => void | Promise<void>; end: () => void };

/** A walkthrough and code's registration result: the agent's request when it sent one, else what is known without it. */
export type WalkthroughRun = { walkthrough: Walkthrough; registration: RegistrationCheck | null };

/** Every address the guide gives: the agent's browser may open them, besides the sites it reaches. */
function guideSites(g: Guide, methods: MethodHint[]): string[] {
  const text = [g.provider.website, g.provider.developerDocsUrl, g.provider.developerConsoleUrl, g.composio.toolkitUrl, ...g.steps.flatMap((s) => [s.url, s.details, ...(s.clicks ?? []).map((c) => c.text)]), ...methods.map((m) => m.where)]
    .filter((x): x is string => !!x)
    .join("\n");
  return [...new Set([...linksIn(text), ...g.endpointChecks.map((e) => e.url)])].filter((u) => /^https?:\/\//i.test(u));
}

/**
 * Run the one walkthrough agent on a saved guide. Writes walkthrough.json, the agent's run and its screenshots to
 * `dir`. Never throws. onCall hears each finished call, after its screenshot is saved; the call waits for it.
 */
export async function runWalkthrough(
  g: Guide,
  dir: string,
  opts: { onCall?: (c: Walkthrough["calls"][number]) => void | Promise<void>; maxMinutes?: number; /** A caster for the agent's browser, by its player name ("Sign up"). */ cast?: (method: string) => Caster } = {},
): Promise<WalkthroughRun> {
  await fs.mkdir(dir, { recursive: true });
  const t0 = Date.now();
  const methods = methodHints(g);
  const startUrl = g.provider.developerConsoleUrl ?? g.provider.website ?? g.provider.developerDocsUrl;
  const redirectUri = g.composio.redirectUri ?? DEFAULT_REDIRECT;
  const domains = [...new Set([g.provider.website, g.provider.developerDocsUrl, g.provider.developerConsoleUrl].map(providerDomain).filter((d): d is string => d !== null))];
  const maxMinutes = Math.max(1, Math.min(opts.maxMinutes ?? MAX_MINUTES, MAX_MINUTES));
  const cast = opts.cast?.("Sign up");
  const base = { slug: g.slug, provider: g.provider.name, startedAt: new Date(t0).toISOString(), model: WALKTHROUGH_MODEL, calls: [] as Walkthrough["calls"] };

  let signUp: SignUp | undefined;
  let registration: RegistrationCheck | null = null;
  let failure: string | null = null;
  let report: Awaited<ReturnType<typeof runBrowserAgent>>["walkReport"];
  let costUsd: number | null = null;
  if (!startUrl) failure = "The guide gives no website of the provider's own to start from.";
  else {
    try {
      // The guide's steps, so the agent can name the step each action works on (code checks it against these sites).
      const steps = g.steps.map((s) => ({ title: s.title, sites: linksIn([s.url, s.details, ...s.clicks.map((c) => c.text)].filter(Boolean).join("\n")) }));
      const providerSites = [g.provider.website, g.provider.developerConsoleUrl, g.provider.developerDocsUrl, startUrl].filter((u): u is string => !!u);
      const r = await runBrowserAgent(g.slug, startUrl, dir, {
        onCall: opts.onCall,
        maxMinutes,
        goal: { provider: g.provider.name, redirectUri },
        steps,
        providerSites,
        walk: { job: walkthroughJob(g, methods, redirectUri), methods: methods.map((m) => m.name), sites: guideSites(g, methods), domains, redirectUri, maxUsd: MAX_USD },
        ...(cast ? { onPage: (p: Page) => cast.follow(p) } : {}),
      }).finally(() => cast?.end());
      report = r.walkReport;
      registration = r.registration ?? null;
      costUsd = r.costUsd;
      failure = r.failure;
      signUp = {
        startUrl,
        outcome: signUpOutcome({ stop: r.stoppedByRule, failure: r.failure, agentOutcome: r.report?.outcome ?? null, finalUrl: r.finalUrl, startUrl }),
        stop: r.stoppedByRule,
        ...(r.wayStops && Object.keys(r.wayStops).length ? { wayStops: r.wayStops } : {}),
        ...notTriedOf(r.notTried ?? waysNotTried(methods.map((m) => m.name), r.calls, r.failure ? "the try itself broke" : "our agent's report does not mention it")),
        ...(r.timeUp?.length ? { timeUp: r.timeUp } : {}),
        label: r.report?.label ? r.report.label.replace(/\s+/g, " ").trim().slice(0, 40) : null,
        summary: r.report?.summary ?? null,
        emailsReceived: r.emailsReceived,
        emailLinksOpened: r.emailLinksOpened,
        finalUrl: r.finalUrl,
        costUsd: r.costUsd,
        failure: r.failure,
        appCreatedAt: r.appCreatedAt ?? null,
        ...(r.agentOutcome ? { agentOutcome: r.agentOutcome } : {}),
        calls: r.calls,
      };
    } catch (e) {
      failure = String(e);
      signUp = { startUrl, outcome: "failed", stop: null, ...notTriedOf(waysNotTried(methods.map((m) => m.name), [], "the try itself broke")), summary: null, emailsReceived: 0, emailLinksOpened: 0, finalUrl: null, costUsd: null, failure, calls: [] };
    }
  }

  // The check of the guide's steps; code writes the create-by-code line from code's own result.
  const calls = signUp?.calls ?? [];
  const steps = report?.steps ?? [];
  const registrationCall = calls.find((c) => c.tool === "register_app" && !c.output.includes("Refused"))?.id ?? null;
  const tries = withoutCreateByCodeEchoes(report?.tries ?? [], registrationCall);
  if (registration && registrationCall) tries.unshift(createByCodeLine(registration, registrationCall));
  const callIds = new Set(calls.map((c) => c.id));
  const run: Walkthrough = {
    ...base,
    durationMs: Date.now() - t0,
    costUsd,
    failure,
    summary: report?.summary ?? null,
    steps,
    tries,
    ...(signUp ? { signUp } : {}),
    // The agent's own result for each method, with proof only to calls that exist.
    ...(report ? { methodResults: report.methods.map((m) => ({ ...m, proof: m.proof.filter((id) => callIds.has(id)) })) } : {}),
    stoppedAtStep: stoppedAtStep(steps),
    problems: report ? checkReport(steps, tries, calls, g.steps.length) : [],
  };
  await fs.writeFile(path.join(dir, "walkthrough.json"), JSON.stringify(run, null, 2), "utf8");
  return { walkthrough: run, registration };
}

const notTriedOf = (n: NotTried[]) => (n.length ? { notTried: n } : {});
