/**
 * Checks on how the agent wrote its steps (numbered clicks, Finished when, complete paste values).
 * Used twice: before the agent's answer is accepted (it is sent back once to fix what breaks a rule), and after the
 * run, where anything still wrong becomes a warning in the run log.
 */
import { parseInline } from "./inline";
import { SESSION_CODE_TITLE } from "./session-code";

type StepLike = {
  title: string;
  owner: string;
  actions?: { who?: string; text: string }[];
  clicks?: { text: string; paste: string | null }[];
  finishedWhen?: string | null;
  url?: string | null;
  why?: string | null;
  role?: string | null;
};

/** A Google scope written as a short name, such as gmail.send or drive.readonly, instead of its full URL. */
const SHORT_GOOGLE_SCOPE = /^(?:gmail|drive|calendar|spreadsheets|documents|userinfo|youtube|contacts|tasks|photoslibrary|presentations|forms|chat|admin)(?:\.[a-z_]+)+$/;

/** Every value a step shows as an example label or a paste block. */
function valuesOf(s: StepLike): string[] {
  const out: string[] = [];
  for (const c of s.clicks ?? []) {
    if (c.paste) out.push(...c.paste.split(/[\s,]+/).filter(Boolean));
    for (const p of parseInline(c.text)) if (p.kind === "example") out.push(p.text);
  }
  return out;
}

/** Every web address a step links to. */
function linksOf(s: StepLike): string[] {
  const texts = [...(s.clicks ?? []).map((c) => c.text), s.why ?? "", s.finishedWhen ?? ""];
  const out = texts.flatMap((t) => parseInline(t).flatMap((p) => (p.kind === "link" ? [p.url] : [])));
  if (s.url) out.push(s.url);
  return out;
}

/** Number of sentences in a click, with markup removed and "e.g." and "i.e." ignored. */
export function sentenceCount(text: string): number {
  const plain = parseInline(text)
    .map((p) => p.text)
    .join("")
    .replace(/\b(e\.g|i\.e|etc)\./gi, "$1");
  return plain.split(/[.!?:]\s+(?=\S)/).filter((x) => x.trim()).length;
}

/** All the text of a step a developer reads, for the order check. */
const textOf = (s: StepLike) => [...(s.actions ?? []).map((a) => a.text), ...(s.clicks ?? []).map((c) => c.text), s.finishedWhen ?? ""].join(" ");

/**
 * Problems with the steps, in plain words, one per broken rule and step.
 * composioConnects: Composio can connect this provider, so code adds the session code step and the agent must not.
 */
export function stepProblems(steps: StepLike[], opts: { composioConnects: boolean }): string[] {
  const out: string[] = [];
  steps.forEach((s, i) => {
    const n = `Step ${i + 1} ("${s.title}")`;
    const someoneActs = s.owner !== "provider" && s.owner !== "customer_admin";
    if (someoneActs && (s.clicks ?? []).length === 0) out.push(`${n} has no clicks. Write the step as numbered single actions in clicks.`);
    // Code writes the auth config step's finishedWhen after the answer is accepted (see withSessionCodeStep).
    if (!s.finishedWhen?.trim() && s.role !== "auth_config") out.push(`${n} has no finishedWhen. Say what the developer sees when the step is done.`);
    const short = valuesOf(s).filter((v) => SHORT_GOOGLE_SCOPE.test(v));
    if (short.length > 0)
      out.push(`${n} gives Google scopes as short names (${short.join(", ")}). Write each as its full URL, e.g. https://www.googleapis.com/auth/gmail.send.`);
    if (linksOf(s).some((u) => /docs\.composio\.dev\/toolkits\//.test(u)))
      out.push(`${n} links to a Composio toolkit page. Do not link to pictures of the screens on Composio's site; link to the provider's own pages.`);
    if (opts.composioConnects && /in your code/i.test(s.title) && s.title !== SESSION_CODE_TITLE)
      out.push(`${n} passes the auth config in code. Leave it out: code adds the "${SESSION_CODE_TITLE}" step.`);
    const joined = (s.clicks ?? []).filter((c) => c.paste && sentenceCount(c.text) > 1);
    if (joined.length > 0)
      out.push(`${n} has a click with a paste value that holds more than one action ("${joined[0].text}"). That click says only "Paste this ... :"; every other instruction, including what the code does with the value, is its own click.`);
    if ((s.clicks ?? []).some((c) => /\bthis form\b/i.test(c.text)))
      out.push(`${n} says "this form". Link straight to the form with a plain name, e.g. "Open the [<Provider> access request form](url)", or say plainly that its own address was not found.`);
  });
  // Order: a step that needs a test user must come after the step that adds test users.
  const adds = steps.findIndex((s) => /test users?/i.test(s.title));
  if (adds > 0) {
    const early = steps.slice(0, adds).findIndex((s) => /test users?/i.test(textOf(s)));
    if (early >= 0)
      out.push(`Step ${early + 1} ("${steps[early].title}") needs a test user, but test users are added later, in step ${adds + 1}. Every step must be doable using only what earlier steps set up: move the step that adds test users before it.`);
  }
  return out;
}

/**
 * When Composio cannot connect the provider (ownCode), the developer's own code needs the authorize and token URLs.
 * authUrls: the two URLs code read in the provider's public OAuth metadata, or null when it found none. Only then is
 * it known that they exist, so only then is a missing one a problem; the agent is never pushed to give a URL that
 * code could not find. Without them, see ownCodeWarnings.
 */
export function ownCodeProblems(steps: StepLike[], opts: { ownCode: boolean; oauthSupported: boolean; authUrls?: string[] | null }): string[] {
  if (!opts.ownCode || !opts.oauthSupported || steps.length === 0 || !opts.authUrls) return [];
  const pasted = steps.flatMap((s) => (s.clicks ?? []).map((c) => c.paste ?? "")).join("\n");
  const missing = opts.authUrls.filter((u) => !pasted.includes(u));
  return missing.length === 0
    ? []
    : [`No step gives ${missing.join(" and ")} as a paste value. Code read ${missing.length === 1 ? "it" : "them"} in the provider's OAuth metadata, and the developer's own code needs ${missing.length === 1 ? "it" : "both"}: give each in its own paste field, in the step where the developer builds the OAuth flow.`];
}

/** For the run log only: Composio cannot connect the provider, code found no OAuth metadata, and no step gives any URL to paste. */
export function ownCodeWarnings(steps: StepLike[], opts: { ownCode: boolean; oauthSupported: boolean; authUrls?: string[] | null }): string[] {
  if (!opts.ownCode || !opts.oauthSupported || steps.length === 0 || opts.authUrls) return [];
  const pasted = steps.flatMap((s) => (s.clicks ?? []).map((c) => c.paste ?? "")).join("\n");
  return /https?:\/\/\S+/.test(pasted) ? [] : ["No step gives an authorize URL or token URL to paste, and code found no OAuth metadata. The developer's own code needs both."];
}
