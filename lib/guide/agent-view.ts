/**
 * The agent view of a guide: the whole guide as plain Markdown for a coding agent, served at /guides/<slug>.md
 * (Aryan, 12 December 2026). The developer prompt (agent-prompt.ts) holds only instructions and a link to this page.
 *
 * Built by code from the saved guide, no model. No screenshots, videos, proof numbers or evidence tables: each fact
 * carries one short label instead, so the agent knows what was checked and what was not. Kept well under 40,000
 * characters: in a test (12 December 2026) agents read a 20,000-character Markdown guide in full, but got only half
 * of a 164,000-character one, the rest as a summary.
 */
import { methodsView } from "./alternate-methods";
import { extraText } from "./extras";
import { stripMarks, withoutMarks } from "./references";
import type { Claim, Guide, GuideStep, TimeRange } from "./schema";
import { displayOrder, sessionSamples } from "./session-code";
import { headlineWait, waitLabel } from "./wait";
import { agentVerifiedSteps, methodStatuses, PERSON_REASONS, signUpReached, type MethodStatus, type Walkthrough } from "./walkthrough";
import { COMPOSIO_CONTACTS } from "./composio-contacts";
import { outcomeOf } from "./outcome";
import { composioSupport } from "./composio-support";
import { rangeText } from "../ui/format";

/** The labels the agent view uses, explained once at the top of the page. */
export const LABELS = {
  code: "(checked by our code)",
  agent: "(seen by our agent, not checked by a person)",
  none: "(not confirmed by a source)",
} as const;
const sources = (url: string) => `(the sources say: ${url})`;


function span(r: TimeRange): string {
  if (r.min === null && r.max === null) return "unknown";
  if (r.min !== null && r.max !== null) return r.min === r.max ? `${r.min} ${r.unit}` : `${r.min} to ${r.max} ${r.unit}`;
  return r.min !== null ? `at least ${r.min} ${r.unit}` : `up to ${r.max} ${r.unit}`;
}

/**
 * The guide's own way: an app made in the provider's developer console, by the steps below. Our two tries of it
 * (signing up with a test email, and opening the steps with no account) are findings about this one way, not ways of
 * their own: a developer reading the primary method and "Browser" as two ways was the mistake agents made in a test.
 */
type Group = "worked" | "stopped" | "other";

function consoleWay(g: Guide, statuses: MethodStatus[]): { group: Group; line: string } {
  const w = g.walkthrough;
  const name = g.provider.name;
  const found: string[] = [];
  const s = w?.signUp;
  // What the sign-up agent reached, by code's own proof (milestones), is kept apart from what stopped it after.
  const reached = signUpReached(s);
  const app = reached.has("App registered");
  const gotAccount = reached.has("Account created");
  if (s) {
    // The agent's own short tag of what it saw, when it gave one (signUp.label): its words, so labelled as such.
    const seen = s.label?.trim() ? `: ${s.label.trim().replace(/\.$/, "")} ${LABELS.agent}` : "";
    const stopped =
      s.stop ? `our agent was stopped by ${PERSON_REASONS[s.stop.reason]} ("${s.stop.text}"). ${LABELS.code}`
      : s.outcome === "email_refused" ? `the site refused our test email address. ${LABELS.code}`
      : s.outcome === "needs_person" ? `our agent was stopped where a person is needed${seen || `. ${LABELS.code}`}`
      : s.outcome === "blocked" ? `the site stopped our agent${seen || `. ${LABELS.code}`}`
      : null;
    if (gotAccount) {
      found.push(`Getting an account: our agent ${app ? "created one and registered an app" : "created one"} with a test email address, reading the confirmation email in its own inbox. Your agent can do the same only if it can read your inbox. ${LABELS.code}`);
      if (!app && stopped) found.push(`After that, ${stopped}`);
    } else if (stopped) found.push(`Getting an account: ${s.stop ? "our agent filled in the sign-up form, and " : ""}${stopped.replace(/^our agent (?=was stopped by)/, s.stop ? "" : "our agent ")}`);
    // A try that broke (for example our own run ran out of time or usage) says nothing about the site.
    else if (s.outcome === "failed") found.push("Getting an account: our test did not finish, so this was not tried.");
    else found.push(`Getting an account: our agent did not get an account${seen || `. ${LABELS.code}`}`);
  }
  const browser = statuses.find((m) => m.name === "Browser");
  // With an account made by our agent, where a visitor with no account is stopped is no longer news.
  if (!gotAccount && w?.stoppedAtStep) {
    const step = displayOrder(g.steps)[w.stoppedAtStep - 1];
    found.push(`Making the app: with no account, our agent was stopped at step ${w.stoppedAtStep}${step ? `, "${step.title}"` : ""}, which needs someone signed in. ${LABELS.code}`);
  } else if (!gotAccount && browser) found.push(`Making the app: with no account, our agent got: ${browser.label.toLowerCase()}. ${LABELS.code}`);
  // Worked when our agent registered an app; stopped when something stopped it; otherwise not tried or not finished.
  const stoppedAny = !!s && (!!s.stop || ["needs_person", "blocked", "email_refused"].includes(s.outcome) || gotAccount);
  const group: Group = app ? "worked" : stoppedAny || (!gotAccount && !!w?.stoppedAtStep) ? "stopped" : "other";
  const head = `- **Your own app, made in ${name}'s developer console** (the steps below): gives an OAuth app with your product's name on the permission screen.`;
  const tail = found.length ? found.map((f) => `  - ${f}`) : ["  - Not tried by our agents."];
  tail.push(`  - Still needs you: your own ${name} account (our agent used its own test account), copying the client secret, and clicking Allow on ${name}'s permission screen.`);
  return { group, line: [head, ...tail].join("\n") };
}

/** A method's result, as one of the three groups of "Ways to get access". */
const GROUP_OF: Record<"worked" | "blocked" | "not_tried" | "neutral", Group> = { worked: "worked", blocked: "stopped", not_tried: "other", neutral: "other" };

/**
 * Every way to get access, in three groups by what happened when our agents tried it: the guide's own route (an app
 * made in the developer console), Composio's shared app, and every alternate method with the result code attached
 * (lib/guide/alternate-methods.ts). One list, so the agent never reads two that disagree.
 */
function waysSection(g: Guide): string[] {
  const name = g.provider.name;
  // A provider with no OAuth has no app to make in a console: its ways are its alternate methods only.
  const oauthApp = outcomeOf(g) !== "no_oauth" && g.status !== "oauth_unknown";
  // Tried means a check really ran: a run that skipped the registration check still saves a "not checked" record.
  const tried = !!g.walkthrough || (!!g.registration && g.registration.result !== "not_checked");
  const ways: Record<Group, string[]> = { worked: [], stopped: [], other: [] };
  if (g.composio.managedOAuth === "yes")
    ways.worked.push(`- **Composio's shared ${name} app**: works now, with nothing to register at ${name}. Drawback: users see Composio's name on the permission screen, not your product's. Still needs you: a Composio account, and clicking Allow on ${name}'s permission screen. ${LABELS.code}`);
  if (oauthApp) {
    const own = consoleWay(g, methodStatuses(g));
    ways[own.group].push(own.line);
  }
  // Each method's own time and cost, with where it comes from (methods written from 13 December 2026 on).
  const stored = new Map((g.alternateMethods ?? []).map((x) => [x.id, x]));
  const proofOf = (c: Claim) => (c.evidence.label === "unverified" || !c.sourceUrl ? LABELS.none : c.evidence.label === "endpoint_checked" ? LABELS.code : sources(c.sourceUrl));
  const valuesOf = (id: string): string => {
    const x = stored.get(id);
    if (!x || (x.readyToTest === undefined && x.cost === undefined)) return "";
    const t = x.readyToTest ? `${rangeText(x.readyToTest.range)} ${proofOf(x.readyToTest.claim)}` : "not published";
    const c = x.cost ? `${x.cost.value} ${proofOf(x.cost.claim)}` : "not published";
    return ` Ready to test (works with your own account): ${t}. Cost: ${c}.`;
  };
  for (const m of methodsView(g)) {
    const r = m.result;
    const docs = m.extras.length ? ` The docs say: ${m.extras.map((e) => `${e.label}: ${extraText(e)}`).join("; ")}.` : "";
    const found = r.found?.length ? ` Our agent found: ${r.found.map((e) => `${e.label}: ${extraText(e)}`).join("; ")} ${LABELS.agent}.` : "";
    // The reason is always the agent's own words; left out when it only repeats the result.
    const said = r.reason?.trim().replace(/\.$/, "") ?? "";
    const reason = said && !r.label.toLowerCase().includes(said.toLowerCase()) ? ` ${said}. ${LABELS.agent}` : "";
    const label = r.by === "code" ? ` ${LABELS.code}` : "";
    const byCode = r.createByCode ? ` Still needs you: signing in and clicking Allow on ${name}'s permission screen when an account connects.` : "";
    const what = stripMarks(m.description).replace(/\s*\n\s*/g, " ").trim();
    ways[GROUP_OF[r.status]].push(`- **${m.name}**: ${r.label.replace(/\.$/, "")}.${label}${reason} Where: ${m.where || "not given"}.${docs}${found} ${what}${valuesOf(m.id)}${byCode}`.replace(/\s+/g, " ").trim());
  }
  return [
    "## Ways to get access",
    "",
    ...(!tried ? ["Our agents have not tried this guide yet.", ""] : []),
    oauthApp
      ? "Grouped by what happened when our agents tried each way. Every way still needs you at some points, at least to sign in to your own account and click Allow; each way says where it can."
      : "Grouped by what happened when our agents tried each way.",
    "",
    "### Ways our agents finished on their own",
    "",
    ...(ways.worked.length ? ways.worked : ["- None."]),
    "",
    "### Ways where our agents were stopped",
    "",
    ...(ways.stopped.length ? ways.stopped : [tried ? "- None: our agents were not stopped on any way they tried." : "- None."]),
    "",
    "### Ways our agents did not try or could not finish",
    "",
    ...(ways.other.length ? ways.other : ["- None."]),
    "",
  ];
}

/** Lines where our agent saw something the guide does not say, kept only when code found no problem with them and a screenshot backs them. */
function seenSection(w: Walkthrough | undefined): string[] {
  if (!w) return [];
  const flagged = new Set(w.problems.map((p) => p.where.toLowerCase()));
  const shot = new Set([...w.calls, ...(w.signUp?.calls ?? [])].filter((c) => c.screenshot && c.verdict).map((c) => c.id));
  const backed = (proof: string[]) => proof.some((id) => shot.has(id));
  const lines = [
    ...w.steps.filter((s) => !flagged.has(`step ${s.number}`)).map((s) => ({ where: `Step ${s.number}`, l: s })),
    ...w.tries.filter((t) => t.kind !== "sign_up_page" && !flagged.has(`${t.kind} ${t.target}`.toLowerCase())).map((t) => ({ where: t.target, l: t })),
  ].filter(({ l }) => (l.guide === "differs" || l.guide === "adds") && l.difference && backed(l.proof));
  if (!lines.length) return [];
  return ["## What our agent saw that the guide does not say", "", ...lines.map(({ where, l }) => `- ${where}: ${l.difference} ${LABELS.agent}`), ""];
}

function stepLines(s: GuideStep, n: number, doneBy?: string): string[] {
  const L = [`### Step ${n}: ${s.title}`];
  if (s.condition) L.push(`Only if: ${s.condition}`);
  if (doneBy) L.push(`Done by our agent or code: ${doneBy} ${LABELS.code}`);
  if (s.url) L.push(`Page: ${s.url}`);
  if (s.details) L.push(s.details);
  s.clicks.forEach((c, i) => {
    L.push(`${i + 1}. ${c.text}`);
    if (c.paste) L.push("   ```", ...c.paste.split("\n").map((l) => `   ${l}`), "   ```");
  });
  if (s.sessionCode) for (const x of sessionSamples(s.sessionCode.toolkit)) L.push(`${x.label}:`, "```", x.code, "```");
  const person = s.actions.filter((a) => a.who === "human").map((a) => a.text);
  const admin = s.actions.filter((a) => a.who === "customer_admin").map((a) => a.text);
  if (person.length) L.push(`Needs a person: ${person.join(" ")}`);
  if (admin.length) L.push(`Needs each customer's admin: ${admin.join(" ")}`);
  if (s.why) L.push(`Why: ${s.why}`);
  if (s.commonMistake) L.push(`Common mistake: ${s.commonMistake}`);
  if (s.draft) L.push(`Draft to adapt (${s.draft.label}):`, "```", s.draft.text, "```");
  if (s.finishedWhen) L.push(`Finished when: ${s.finishedWhen}`);
  const unconfirmed = s.claims.filter((c: Claim) => c.evidence.label === "unverified").map((c) => c.text);
  for (const t of unconfirmed) L.push(`${LABELS.none} ${t}`);
  return [...L, ""];
}

export function agentView(marked: Guide, humanUrl: string): string {
  const g = withoutMarks(marked);
  const name = g.provider.name;
  const steps = displayOrder(g.steps);
  const done = new Map(agentVerifiedSteps(g).map((d) => [d.step, d.how]));
  const L: string[] = [];

  L.push(
    outcomeOf(g) === "no_oauth" ? `# ${name}: no OAuth app to register. Guide for coding agents` : g.status === "oauth_unknown" ? `# ${name}: not known whether it offers OAuth. Guide for coding agents` : `# ${name}: OAuth setup guide for coding agents`,
    "",
    `Written ${g.generatedAt.slice(0, 10)}${g.walkthrough ? `, tried by our agents ${g.walkthrough.startedAt.slice(0, 10)}` : ""}. The same guide for people, with its sources and screenshots: ${humanUrl}`,
    "",
    "Labels used on this page:",
    `- ${LABELS.code}: our site's code saw it happen or found it on the page.`,
    `- ${sources("link")}: a quote on that page says it, and our code found the quote there.`,
    `- ${LABELS.agent}: our testing agent's own report.`,
    `- ${LABELS.none}: the guide says it, but no source was found.`,
    "Steps and facts with no label come from the provider's documentation, checked by our site.",
    "",
  );

  L.push(`## About ${name}`, "", g.summary);
  if (g.overview) L.push("", g.overview.howItWorks, "", `What surprises people: ${g.overview.surprises}`, "", `Decide first: ${g.overview.decideFirst}`);
  // A provider with no OAuth: no difficulty or times are calculated, and with no other way to connect, no ways either.
  const unknown = g.status === "oauth_unknown";
  const noOauth = outcomeOf(g) === "no_oauth" || unknown;
  const noWay = noOauth && g.steps.length === 0 && methodsView(g).length === 0;
  if (unknown) L.push("", `- OAuth: unknown. No page from ${name} says how outside apps get access, so there are no steps.`, "- Difficulty, hands-on time and waiting time: unknown.", "");
  else if (noOauth) L.push("", "- Difficulty, hands-on time and waiting time: not calculated, because there is no OAuth method.", "");
  else
    L.push(
      "",
      `- Difficulty: ${g.difficulty.headline}`,
      `- Hands-on time: ${span(g.time.ownAccount.handsOn.range)}`,
      `- Waiting time before outside users can connect: ${waitLabel(headlineWait(g.time.outsideUsers, g.difficulty.rating))}`,
      "",
    );
  if (noWay) L.push("## Ways to get access", "", "None was found. What our searchers checked is listed below.", "");
  else L.push(...waysSection(g));
  L.push(...seenSection(g.walkthrough));

  L.push(`## Links and permissions for ${name}`, "");
  if (g.provider.developerConsoleUrl) L.push(`- Developer console: ${g.provider.developerConsoleUrl}`);
  if (g.provider.developerDocsUrl) L.push(`- Developer docs: ${g.provider.developerDocsUrl}`);
  for (const c of g.oauth.endpointClaims) if (c.endpointUrl) L.push(`- ${c.endpointUrl}: ${c.text}`);
  if (g.composio.redirectUri) L.push(`- If you connect through Composio, the redirect address to add at ${name}: ${g.composio.redirectUri}`);
  if (g.scopes.length) {
    L.push("", "Permissions (scopes). Take only what the product needs:");
    for (const s of g.scopes) L.push(`- \`${s.name}\`: ${s.purpose}${s.sensitivity === "normal" || s.sensitivity === "unknown" ? "" : ` (${s.sensitivity}${s.effectOnReview ? `: ${s.effectOnReview}` : ""})`}`);
  }
  L.push("");

  if (steps.length) {
    L.push("## Steps", "", "Written for a person doing the setup by hand.", "");
    steps.forEach((s, i) => L.push(...stepLines(s, i + 1, done.get(i + 1))));
  }

  if (g.blockers.length && !noOauth) {
    L.push("## Problems people hit, and what to do about each", "");
    for (const b of g.blockers) {
      L.push(`### ${b.whatYouSee}`, `- Why: ${b.why}`, `- Fix: ${b.fix}`);
      if (b.workaround) L.push(`- Another way: ${b.workaround}`);
      L.push("");
    }
  }

  L.push("## Who to contact when you are stuck", "");
  if (!g.contacts) L.push(`${name}: this guide was made before contacts were collected. Look for ${name}'s developer support page.`);
  else if (g.contacts.length === 0) L.push(`${name}: no developer contact was found.`);
  else {
    L.push(`${name}:`);
    for (const c of g.contacts) L.push(`- ${c.kind}: ${c.name}, ${c.url}. Bring here: ${c.useFor} ${c.claim.evidence.label === "unverified" ? LABELS.none : sources(c.claim.sourceUrl ?? c.url)}`);
  }
  // Composio's contacts only where Composio connects the provider in some way (Aryan, 13 December 2026).
  if (composioSupport(g.composio) !== "not_supported") {
    L.push("", "Composio, for problems with a Composio auth config or connection:");
    const composioDocs = g.composio.toolkitUrl ?? g.composio.toolkit?.url ?? null;
    if (composioDocs) L.push(`- Docs: Composio's ${name} page, ${composioDocs}`);
    for (const c of COMPOSIO_CONTACTS) L.push(`- ${c.kind}: ${c.name}, ${c.url}. Bring here: ${c.useFor}`);
  }
  L.push("");

  if (g.searched?.length) {
    L.push("## What our searchers checked and did not find", "");
    for (const q of g.searched) L.push(`- ${q.question} ${q.note} ${LABELS.agent}${q.tried.length ? ` Searches and pages: ${q.tried.join("; ")}. ${LABELS.code}` : ""}`);
    L.push("");
  }

  if (g.couldNotVerify.length && !noOauth) {
    L.push("## What this guide could not confirm, and who to ask", "");
    for (const q of g.couldNotVerify) L.push(`- ${q.question} Ask: ${q.whoToAsk}. Look: ${q.whereToLook}.`);
    L.push("");
  }
  // Quotes from providers' docs can carry em dashes; the agent view never shows one.
  // The writer marks key numbers ==like this== for the page's highlight; plain text has no highlight.
  return L.join("\n").replace(/\s*\u2014\s*/g, ", ").replace(/==([^=\n]+)==/g, "$1");
}
