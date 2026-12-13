/**
 * What the search agent hands to the writer: findings per question, each checked by code against the page it
 * quotes, plus what was tried and the dead ends. The searcher may not stop until every question is either
 * answered with a checked finding or closed as not found after real attempts (see coverageGaps).
 */
import { routeWhereProblem } from "../guide/routes";
import { unquotedTokens } from "../guide/support";
import { findQuote } from "../guide/quote-check";
import type { RunContext } from "./context";
import { urlKey } from "./web";

/** The fixed questions the searcher must cover for every provider. Keys are stable. */
export const SEARCH_QUESTIONS = {
  create_app: "How does a developer create the OAuth app? The console URL, the steps and fields, and whether anyone can do it or it is by request only.",
  scopes: "Which scopes does common use need, and which scopes are sensitive or restricted and change the review?",
  own_account: "Does the app work with the developer's own account at once, or does the provider have to act first? Any activation delay?",
  user_limits: "Is there a limit on users, installs, workspaces or organisations before review or approval? How do test users work?",
  review_rules:
    "What review or approval gates outside users or a public listing, and what does it require: security assessment, paid audit, business verification, privacy policy, demo video, partner agreement or sales contact?",
  review_time_official: "How long does review or approval take, in the provider's own words (docs, FAQ, support pages, staff posts)?",
  review_time_reports: "How long did review or approval take for real developers? Dated first-hand reports (forums, GitHub issues, Hacker News, Stack Overflow, blogs).",
  cost: "What does it cost to test and to launch? Developer plans, per-connection fees, and any third party the provider requires (for example a security assessor), with prices from whoever charges them.",
  customer_admin: "Must each customer's admin approve or install the app before their users can connect?",
  contacts:
    "Where can a developer get help with the OAuth app or its review, from the provider itself: its review or partner team, developer forum or Q and A, community chat, bug tracker, support form or email, paid support, status page? For each, the address and a quote from the provider's own page that names the channel.",
  composio_redirect: "Which redirect URI does Composio use for this provider? Take it from Composio's toolkit page for the provider.",
  alternate_methods:
    "Every route to the provider's users' data other than registering the app in its website, documented or not: the same kind of app registered by an API call, a command-line tool, an SDK or a setup link; a provider MCP server (with dynamic client registration or not); API keys or personal tokens; a partner programme; a marketplace install. For each: what it gives, where it is, what it needs (an account, a person, a review, payment, a phone), and whether Composio supports it.",
} as const;
export type QuestionKey = keyof typeof SEARCH_QUESTIONS;

/** A short plain name for each question, for pages that list what the searchers looked for. */
export const QUESTION_LABELS: Record<QuestionKey, string> = {
  create_app: "How to create an OAuth app",
  scopes: "Which permissions (scopes) apps need",
  own_account: "Whether the app works with your own account at once",
  user_limits: "Limits on users before review",
  review_rules: "What a review requires",
  review_time_official: "How long a review takes, in the provider's words",
  review_time_reports: "How long a review took for developers",
  cost: "What it costs",
  customer_admin: "Whether each customer's admin must approve",
  contacts: "Where developers get help",
  composio_redirect: "Composio's redirect address",
  alternate_methods: "Other ways to connect: API keys, an MCP server, a partner programme",
};
export const QUESTION_KEYS = Object.keys(SEARCH_QUESTIONS) as QuestionKey[];

export type StatedBy = "provider_docs" | "provider_staff" | "developer_report" | "third_party" | "composio";

export type Finding = {
  question: QuestionKey;
  claim: string;
  sourceUrl: string;
  quote: string;
  statedBy: StatedBy;
  /** alternate_methods only: the way to API access this finding is about, as the searcher described it and code checked. */
  route?: RouteInfo;
  /** Set by code: the quote was found word for word on the page as read. */
  confirmed: true;
};

/** A way to API access as the searcher records it: what it gives, where (an address or a command), and what it needs. */
export type RouteInfo = { name: string; gives: string; where: string; needs: string[] };
export { routeWhereProblem };

export type Closure = {
  question: QuestionKey;
  status: "answered" | "partly" | "not_found" | "not_applicable";
  /** Searches and URLs the agent says it tried for this question. */
  tried: string[];
  /** The tried items that code could match to a real search or page read in this run. */
  verifiedTried: string[];
  note: string;
  /** create_app only: whether outside apps can get an OAuth app from the provider, as the searcher judged it. */
  oauth?: OauthAnswer;
};

export const OAUTH_ANSWERS = ["yes", "no", "unclear"] as const;
export type OauthAnswer = (typeof OAUTH_ANSWERS)[number];

export type DeadEnd = { what: string; why: string };

/**
 * True when the searchers recorded no finding at all and read at least one page on the provider's own site: then code
 * writes the page and no writer runs. With no page of the provider's own site read (a site that blocks us, or no
 * website known), the writer judges as before. Domains are the provider's registrable domains (providerDomain).
 */
export function foundNothing(store: FindingsStore, reads: { url: string; finalUrl: string | null; checkable: boolean }[], domains: string[]): boolean {
  if (store.findings.length > 0 || domains.length === 0) return false;
  const onOwnSite = (u: string | null) => {
    try {
      const host = new URL(u ?? "").hostname.toLowerCase();
      return domains.some((d) => host === d || host.endsWith(`.${d}`));
    } catch {
      return false;
    }
  };
  return reads.some((r) => r.checkable && (onOwnSite(r.finalUrl) || onOwnSite(r.url)));
}

/** Minimum real attempts before a question may be closed as not found. */
export const MIN_ATTEMPTS_FOR_NOT_FOUND = 3;
/** Of those, how many must be distinct web searches (forum searches and page reads do not count here). */
export const MIN_WEB_SEARCHES_FOR_GAP = 2;

export class FindingsStore {
  readonly findings: Finding[] = [];
  readonly closures = new Map<QuestionKey, Closure>();
  /** Every search the agent ran (web and forum), as typed. */
  readonly searches: string[] = [];
  deadEnds: DeadEnd[] = [];
  openLeads: string[] = [];
  summary = "";

  constructor(private readonly ctx: RunContext) {}

  /** Check a finding's quote against the stored page text. Returns an error message, or null when it was recorded. */
  record(f: Omit<Finding, "confirmed">): string | null {
    if (!(f.question in SEARCH_QUESTIONS)) return `Unknown question "${f.question}". Use one of: ${QUESTION_KEYS.join(", ")}.`;
    const page = this.ctx.findPage(f.sourceUrl);
    if (!page) return `You have not read ${f.sourceUrl} in this run. Read it with read_page first, then record the finding with a quote copied from it.`;
    if (!page.checkable) return `${f.sourceUrl} has no readable text, so no quote from it can be checked. Find the fact on another page.`;
    // In a JSON answer (an endpoint check) a field and its value count as words, not as one long word.
    const json = /^\s*[[{]/.test(page.text);
    const words = f.quote.trim().split(json ? /[\s,:{}[\]"]+/ : /\s+/).filter(Boolean).length;
    // One JSON field with its value is enough to prove a setting; text needs a passage.
    if (words < (json ? 2 : 4)) return json ? "The quote is too short to check. Copy at least one whole field with its value." : "The quote is too short to check. Copy a passage of 5 to 60 words.";
    if (!findQuote(page.text, f.quote).found) {
      return `The quote was not found word for word on ${f.sourceUrl}. Copy it exactly from the read_page output. When it joins pieces with " ... ", each piece must be exact, in page order and close together.`;
    }
    // Every number, date and name in the claim must be in its quote, so the finding carries its own proof.
    // The page's title and address, and about 300 characters each side of the quote, can name the quote's subject.
    const around = findQuote(page.text, f.quote, 300).excerpt ?? "";
    const missing = unquotedTokens(f.claim, f.quote, [page.title ?? "", page.finalUrl ?? "", f.sourceUrl, around].join(" "));
    if (missing.length > 0) {
      return `Your claim has ${missing.map((t) => `"${t}"`).join(", ")}, which the quote does not contain. Quote the passage that shows ${missing.length > 1 ? "them" : "it"} (join pieces of the page with " ... "), write the claim as the quote states it, or record each fact as its own finding.`;
    }
    if (f.route) {
      if (f.question !== "alternate_methods") return "Only alternate_methods findings carry a route. Leave route out for this question.";
      const p = routeWhereProblem(f.route, f.sourceUrl, f.quote, page.text);
      if (p) return p;
    }
    const dup = this.findings.find((x) => x.question === f.question && x.quote === f.quote && urlKey(x.sourceUrl) === urlKey(f.sourceUrl));
    if (!dup) this.findings.push({ ...f, confirmed: true });
    return null;
  }

  /** Close a question. Tried items are matched against real searches and reads. Returns an error message or null. */
  close(c: Omit<Closure, "verifiedTried">): string | null {
    if (!(c.question in SEARCH_QUESTIONS)) return `Unknown question "${c.question}". Use one of: ${QUESTION_KEYS.join(", ")}.`;
    if (c.question === "create_app" && !c.oauth) return 'To close "create_app", also give oauth: yes, no or unclear, as the instructions say.';
    const verifiedTried = c.tried.filter((t) => this.wasTried(t));
    if (c.status === "answered" && !this.findings.some((f) => f.question === c.question)) {
      return `"${c.question}" has no recorded finding yet. Record at least one with record_finding (a checked quote), or close it as partly or not_found.`;
    }
    if ((c.status === "not_found" || c.status === "partly") && verifiedTried.length < MIN_ATTEMPTS_FOR_NOT_FOUND) {
      return `To close "${c.question}" as ${c.status.replace("_", " ")}, list at least ${MIN_ATTEMPTS_FOR_NOT_FOUND} searches you ran or pages you read for it in this run (copy the query or URL exactly). ${verifiedTried.length} of the items you listed match a real search or read. If you have not tried that much yet, keep hunting first.`;
    }
    const webTried = verifiedTried.filter((t) => this.isWebSearch(t)).length;
    if ((c.status === "not_found" || c.status === "partly") && webTried < MIN_WEB_SEARCHES_FOR_GAP) {
      return `Before closing "${c.question}" as ${c.status.replace("_", " ")}, run at least ${MIN_WEB_SEARCHES_FOR_GAP} different web searches for it (different wordings, the provider's own terms, its developer FAQ or support pages) and list them in tried. ${webTried} of the items you listed are web searches you ran.`;
    }
    if (c.question === "review_time_reports" && c.status !== "answered" && c.status !== "not_applicable" && !verifiedTried.some((t) => this.isCommunityAttempt(t))) {
      return 'Developer reports live in forums and communities. Before closing "review_time_reports" without a full answer, search the provider\'s forum or community with search_forum, or read at least one forum, GitHub issue, Stack Overflow or Hacker News thread about the review, and list it in tried.';
    }
    this.closures.set(c.question, { ...c, verifiedTried });
    return null;
  }

  /** Searches made with search_forum, recorded by the searcher's hook. */
  readonly forumSearches: string[] = [];
  /** Searches made with WebSearch, recorded by the searcher's hook. */
  readonly webSearches: string[] = [];

  private isWebSearch(item: string): boolean {
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    return !/^https?:\/\//i.test(item.trim()) && this.webSearches.some((s) => norm(s) === norm(item));
  }

  private isCommunityAttempt(item: string): boolean {
    const t = item.trim();
    if (/^https?:\/\//i.test(t)) return /forum|community|discuss|stackoverflow\.com|stackexchange\.com|github\.com\/[^/]+\/[^/]+\/(issues|discussions)|news\.ycombinator\.com|\/t\/|\/discussion\//i.test(t);
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    return this.forumSearches.some((s) => norm(s) === norm(t) || norm(s).includes(norm(t)) || norm(t).includes(norm(s)));
  }

  private wasTried(item: string): boolean {
    const t = item.trim();
    if (/^https?:\/\//i.test(t)) return this.ctx.pageReads.some((r) => urlKey(r.url) === urlKey(t) || (r.finalUrl && urlKey(r.finalUrl) === urlKey(t)));
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    return this.searches.some((s) => norm(s) === norm(t) || norm(s).includes(norm(t)) || norm(t).includes(norm(s)));
  }

  /** Questions (of `keys`, default all) that are not closed yet. */
  coverageGaps(keys: readonly QuestionKey[] = QUESTION_KEYS): QuestionKey[] {
    return keys.filter((q) => !this.closures.has(q));
  }

  /** One line per question for the agent: what is recorded and what is still open. */
  status(): string {
    return QUESTION_KEYS.map((q) => {
      const n = this.findings.filter((f) => f.question === q).length;
      const c = this.closures.get(q);
      return `- ${q}: ${n} finding${n === 1 ? "" : "s"}${c ? `, closed as ${c.status}` : ", open"}`;
    }).join("\n");
  }

  /** The hand-over for the writer, as text. */
  dossier(): string {
    const parts: string[] = [];
    for (const q of QUESTION_KEYS) {
      const fs = this.findings.filter((f) => f.question === q);
      const c = this.closures.get(q);
      parts.push(`## ${q}: ${SEARCH_QUESTIONS[q]}`);
      parts.push(`Status: ${c ? c.status : "not closed by the searcher"}${c?.note ? `. Searcher's note: ${c.note}` : ""}`);
      if (fs.length === 0) parts.push("No checked findings.");
      for (const f of fs) {
        parts.push(`- F${this.findings.indexOf(f) + 1}. Claim: ${f.claim}\n  Source: ${f.sourceUrl} (${f.statedBy})\n  Quote (checked word for word): "${f.quote}"`);
      }
      if (c && c.verifiedTried.length) parts.push(`Tried: ${c.verifiedTried.join(" | ")}`);
      parts.push("");
    }
    if (this.deadEnds.length) parts.push("## Dead ends", ...this.deadEnds.map((d) => `- ${d.what}: ${d.why}`), "");
    if (this.openLeads.length) parts.push("## Leads not followed", ...this.openLeads.map((l) => `- ${l}`), "");
    const read = [...new Set(this.ctx.pageReads.filter((r) => r.checkable && r.readBy !== "verifier").map((r) => r.finalUrl ?? r.url))];
    parts.push("## Pages read (you may open these again with read_page)", ...read.map((u) => `- ${u}`));
    const shots = this.screenshots();
    if (shots.length) {
      parts.push(
        "",
        "## Screenshots on pages read",
        "Image markers as they appear on those pages, with the page. Use one for a step only when its description or the text around it on that page shows it is that step's screen (open the page with read_page and find the URL to check).",
        ...shots,
      );
    }
    if (this.summary) parts.unshift(`Searcher's summary: ${this.summary}`, "");
    return parts.join("\n");
  }

  /** The finding a claim cites by number: "F12" in quote. Null when the quote is ordinary text. */
  cited(quote: string | null): Finding | null {
    const m = quote?.trim().match(/^F(\d+)$/);
    return (m && this.findings[Number(m[1]) - 1]) || null;
  }

  /** Image markers ([Image: alt | URL]) in the text of pages read, Composio's toolkit page first. At most 40. */
  screenshots(): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const pages = [...new Set(this.ctx.pages.values())].sort((a, b) => Number(/composio\.dev/.test(b.url)) - Number(/composio\.dev/.test(a.url)));
    for (const p of pages) {
      if (!p.checkable) continue;
      for (const m of p.text.matchAll(/\[Image: [^\]\n]{0,300}\]/g)) {
        if (seen.has(m[0]) || out.length >= 40) continue;
        seen.add(m[0]);
        out.push(`- ${m[0]} (on ${p.finalUrl ?? p.url})`);
      }
    }
    return out;
  }

  toJSON() {
    return {
      summary: this.summary,
      findings: this.findings,
      closures: [...this.closures.values()],
      searches: this.searches,
      deadEnds: this.deadEnds,
      openLeads: this.openLeads,
    };
  }
}
