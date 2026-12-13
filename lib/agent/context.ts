/**
 * Per-run state shared by the agent's tools, the verifier and the event log.
 */
import type { EndpointCheck, EventKind, PageRead } from "../guide/schema";
import { fetchPageText, urlKey, type PageText } from "./web";

export type Emit = (kind: EventKind, message: string, extra?: { url?: string; data?: Record<string, unknown>; agent?: string }) => void;

/** An emit that tags every event with the agent that produced it (see RunEvent.agent). */
export function emitAs(emit: Emit, agent: string, onEvent?: (kind: EventKind, extra: { url?: string }) => void): Emit {
  return (kind, message, extra = {}) => {
    onEvent?.(kind, extra);
    emit(kind, message, { ...extra, agent });
  };
}

export class RunContext {
  /** Raw page text by canonical URL. Quote checks run against this. */
  readonly pages = new Map<string, PageText>();
  readonly pageReads: PageRead[] = [];
  readonly endpointChecks: EndpointCheck[] = [];
  /**
   * The OAuth server settings files read in this run (by the searchers' check_endpoint or by code), with what each
   * lists. Kept whole here: a stored endpoint check keeps only the start of the body, which may cut the registration
   * address off. The writer gets every one of them (lib/agent/oauth-metadata.ts).
   */
  readonly oauthFiles = new Map<string, OauthFile>();
  readonly startedAt = Date.now();
  /** Every message of the research agent's conversation (not the streaming deltas), saved next to the run log. */
  readonly transcript: unknown[] = [];
  /** After this time the agent's tools tell it to stop researching and write. */
  softDeadline = Infinity;

  constructor(readonly emit: Emit) {}

  get pastSoftDeadline(): boolean {
    return Date.now() > this.softDeadline;
  }

  /** Read a page once per run; later calls use the stored text. */
  async getPage(url: string, readBy: PageRead["readBy"]): Promise<PageText> {
    const key = urlKey(url);
    const cached = this.pages.get(key);
    // A page the site was too busy to give is asked for again, not remembered as unreadable.
    if (cached && (cached.checkable || cached.status !== 429)) return cached;
    const page = await fetchPageText(url);
    this.pages.set(key, page);
    if (page.finalUrl) this.pages.set(urlKey(page.finalUrl), page);
    this.pageReads.push({
      url,
      finalUrl: page.finalUrl,
      status: page.status,
      chars: page.text.length,
      checkable: page.checkable,
      note: page.note,
      readBy,
      method: page.method,
    });
    return page;
  }

  /**
   * Add passages the agent found in a page's raw HTML to that page's text, so quotes from them are
   * checked like any other quote. They really are in the page; only the normal reader skipped them.
   */
  addRawPassages(url: string, passages: string[]): void {
    const page = this.findPage(url);
    if (!page) return;
    const fresh = passages.filter((p) => !page.text.includes(p));
    if (fresh.length === 0) return;
    page.text = `${page.text}\n\n[Passages from the page's raw HTML]\n${fresh.join("\n\n")}`.trim();
    if (page.text.length >= 100) page.checkable = true;
    for (const r of this.pageReads) {
      if (urlKey(r.url) === urlKey(url) || (r.finalUrl && page.finalUrl && urlKey(r.finalUrl) === urlKey(page.finalUrl))) {
        r.chars = page.text.length;
        r.checkable = page.checkable;
      }
    }
  }

  /**
   * Keep a check_endpoint answer (the body the agent saw) as a page, so a quote from it can be recorded and checked
   * like any other (13 December 2026: facts from OAuth metadata could not be recorded). A page already read wins.
   */
  addEndpointPage(url: string, finalUrl: string | null, status: number, body: string): void {
    const key = urlKey(url);
    if (this.pages.has(key) || !body.trim()) return;
    const page: PageText = { url, finalUrl, status, title: null, text: body, checkable: true, note: "The answer of an endpoint check (check_endpoint)." };
    this.pages.set(key, page);
    if (finalUrl) this.pages.set(urlKey(finalUrl), page);
    this.pageReads.push({ url, finalUrl, status, chars: body.length, checkable: true, note: page.note, readBy: "agent", method: page.method });
  }

  findPage(url: string): PageText | undefined {
    return this.pages.get(urlKey(url));
  }

  findEndpointCheck(url: string): EndpointCheck | undefined {
    const key = urlKey(url);
    return this.endpointChecks.find((c) => urlKey(c.url) === key);
  }
}

/** What one OAuth server settings file lists. Null for a field the file does not have. */
export type OauthFile = { url: string; issuer: string | null; authorize: string | null; token: string | null; registration: string | null };

/** The OAuth fields of a settings file's body, or null when the body is not one (no authorize and no token address). */
export function oauthFileOf(url: string, body: string): OauthFile | null {
  try {
    const j = JSON.parse(body) as Record<string, unknown>;
    const str = (k: string) => (typeof j[k] === "string" && URL.canParse(j[k] as string) ? (j[k] as string) : null);
    const f = { url, issuer: str("issuer"), authorize: str("authorization_endpoint"), token: str("token_endpoint"), registration: str("registration_endpoint") };
    return f.authorize || f.token ? f : null;
  } catch {
    return null;
  }
}
