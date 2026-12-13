/**
 * Safe public web access for the agent's tools and for the verifier.
 * Only http and https to public addresses. Blocks localhost, private, link-local and other
 * internal ranges, re-checked on every redirect. Timeouts and size caps on every request.
 */
import { lookup } from "node:dns/promises";
import net from "node:net";
import { hasPlainDataShape, isKnownForumHost, looksLikeDiscourse, plainDataText } from "./forums";
import { browserMode, renderPage } from "./browser";

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 4_000_000;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; oauth-guide-research/0.1; reads public documentation)";

export class BlockedUrlError extends Error {}

function ipv4IsPrivate(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // the rest of 192.0.x.x is ordinary web hosting
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast and reserved
  );
}

function ipIsPrivate(ip: string): boolean {
  if (net.isIPv4(ip)) return ipv4IsPrivate(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4IsPrivate(mapped[1]);
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") || // unique local
    /^fe[89ab]/.test(v6) || // link-local
    v6.startsWith("ff") || // multicast
    v6.startsWith("::ffff:") ||
    v6.startsWith("64:ff9b:")
  );
}

/** Throws BlockedUrlError unless the URL is http(s) on a public address. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError(`Not a valid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedUrlError("Only http and https URLs are allowed.");
  if (url.username || url.password) throw new BlockedUrlError("URLs with credentials are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new BlockedUrlError("Local addresses are not allowed.");
  }
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new BlockedUrlError(`Could not resolve ${host}.`);
  if (addrs.some((a) => ipIsPrivate(a.address))) throw new BlockedUrlError("Private or internal addresses are not allowed.");
  return url;
}

export type FetchResult = {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  /** The same response as raw bytes, for images. */
  bytes: Buffer;
  truncated: boolean;
};

/** A site that answers "too many requests" is left alone until this time (by host), then asked again. */
const quietUntil = new Map<string, number>();
const MAX_WAITS = 2;
const MAX_WAIT_MS = 20_000;

/** How long a 429 answer asks us to wait: its Retry-After (seconds or a date), else 5 then 10 seconds. At most 20. */
export function waitFor429(retryAfter: string | null, attempt: number, now = Date.now()): number {
  const asked = retryAfter === null ? NaN : /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now;
  return Math.min(MAX_WAIT_MS, Math.max(0, Number.isNaN(asked) ? 5_000 * (attempt + 1) : asked));
}

/** GET a public URL, following redirects manually so each hop is checked. Waits and tries again when a site asks to slow down. */
export async function safeGet(raw: string, accept?: string): Promise<FetchResult> {
  const host = URL.canParse(raw) ? new URL(raw).host : raw;
  for (let attempt = 0; ; attempt++) {
    const pause = (quietUntil.get(host) ?? 0) - Date.now();
    if (pause > 0) await new Promise((r) => setTimeout(r, pause));
    const { retryAfter, ...res } = await getOnce(raw, accept);
    if (res.status !== 429 || attempt >= MAX_WAITS) return res;
    quietUntil.set(host, Date.now() + waitFor429(retryAfter, attempt));
  }
}

async function getOnce(raw: string, accept = "text/html,application/json,text/plain;q=0.9,*/*;q=0.5"): Promise<FetchResult & { retryAfter: string | null }> {
  let current = (await assertPublicUrl(raw)).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: { "user-agent": USER_AGENT, accept, "accept-language": "en" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      const next = new URL(res.headers.get("location")!, current).toString();
      await res.body?.cancel().catch(() => {});
      current = (await assertPublicUrl(next)).toString();
      continue;
    }
    const { text, bytes, truncated } = await readCapped(res);
    return {
      url: raw,
      finalUrl: current,
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      body: text,
      bytes,
      truncated,
      retryAfter: res.headers.get("retry-after"),
    };
  }
  throw new Error("Too many redirects.");
}

async function readCapped(res: Response): Promise<{ text: string; bytes: Buffer; truncated: boolean }> {
  if (!res.body) return { text: "", bytes: Buffer.alloc(0), truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  return { text: bytes.toString("utf8"), bytes, truncated };
}

// ---------------------------------------------------------------------------
// HTML to text
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", hellip: "...",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "(c)", reg: "(R)", trade: "(TM)",
  middot: "·", bull: "•", times: "x", rarr: "->", larr: "<-",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export type PageImage = { url: string; alt: string };

/** Images that are page furniture, not screenshots of a step. */
const NOT_A_SCREENSHOT = /logo|icon|avatar|badge|sprite|favicon|emoji|spinner|pixel|tracking/i;

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  return m ? decodeEntities(m[2] ?? m[3] ?? "").trim() : null;
}

/**
 * Replace each content image with a marker "[Image: alt | absolute URL]" so the agent sees where it sits
 * in the text, and collect the images so code can later check that a cited image was really on a page.
 */
function markImages(html: string, baseUrl: string | null, images: PageImage[]): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, "src") || attr(tag, "data-src");
    if (!src || src.startsWith("data:")) return " ";
    let url: string;
    try {
      url = new URL(src, baseUrl ?? undefined).toString();
    } catch {
      return " ";
    }
    if (!/^https?:/.test(url) || /\.svg(\?|$)/i.test(url)) return " ";
    const alt = (attr(tag, "alt") ?? "").replace(/[|\]\[]/g, " ").replace(/\s+/g, " ").trim();
    if (NOT_A_SCREENSHOT.test(url) || NOT_A_SCREENSHOT.test(alt)) return " ";
    const w = Number(attr(tag, "width"));
    if (Number.isFinite(w) && w > 0 && w < 120) return " ";
    if (!images.some((i) => i.url === url)) images.push({ url, alt });
    return `\n[Image: ${alt || "no description"} | ${url}]\n`;
  });
}

/** Strip HTML to readable text. Keeps line breaks at block elements, the page title and image markers. */
export function htmlToText(html: string, baseUrl: string | null = null): { title: string | null; text: string; images: PageImage[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : null;
  const images: PageImage[] = [];
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<img\b[^>]*>/gi, (tag) => markImages(tag, baseUrl, images))
    // Pages served as Markdown write images as ![alt](url): treat them like <img> tags.
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m, alt: string, src: string) =>
      markImages(`<img src="${src.replace(/"/g, "&quot;")}" alt="${alt.replace(/"/g, "&quot;")}">`, baseUrl, images),
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|ul|ol|h[1-6]|tr|table|pre|blockquote|header|footer|nav|main|dd|dt|summary|details)>/gi, "\n")
    .replace(/<(li)\b[^>]*>/gi, "\n- ")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s)
    .replace(/[ \t\f\v\r ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text: s, images };
}

/** Below this many characters of readable text a page is treated as not checkable. */
export const MIN_READABLE_CHARS = 400;

/** How the text of a page was obtained. */
export type ReadMethod = "html" | "hidden_text" | "markdown" | "forum_data" | "browser" | "none";

export type PageText = {
  url: string;
  finalUrl: string | null;
  status: number | null;
  title: string | null;
  text: string;
  checkable: boolean;
  note: string | null;
  method?: ReadMethod;
  /** The HTML as received, kept in memory only, for read_page's search of the raw page. */
  raw?: string;
  /** Content images found on the page, in order. Absent for pages read as plain data. */
  images?: PageImage[];
};

// ---------------------------------------------------------------------------
// Text hidden in the HTML
// ---------------------------------------------------------------------------

/** Pull plain strings out of JSON-LD: article bodies, forum posts and answers, with author and date where given. */
function jsonLdText(html: string): string {
  const out: string[] = [];
  const blocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  const seen = new Set<string>();
  const visit = (v: unknown, depth: number) => {
    if (depth > 12 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => visit(x, depth + 1));
    const o = v as Record<string, unknown>;
    const name = (x: unknown) => (typeof x === "string" ? x : x && typeof x === "object" ? String((x as Record<string, unknown>).name ?? "") : "");
    const bodyText = [o.articleBody, o.text, o.reviewBody].find((x) => typeof x === "string" && x.trim().length > 0) as string | undefined;
    const head = [o.headline, o.name].find((x) => typeof x === "string") as string | undefined;
    if (bodyText) {
      const plain = htmlToText(bodyText).text;
      if (!seen.has(plain)) {
        seen.add(plain);
        const who = name(o.author);
        const when = (o.dateCreated ?? o.datePublished ?? o.dateModified ?? "") as string;
        out.push(`${head && !plain.startsWith(head) ? head + "\n" : ""}${who || when ? `[${[who, String(when).slice(0, 10)].filter(Boolean).join(", ")}]\n` : ""}${plain}`);
      }
    }
    for (const [k, x] of Object.entries(o)) if (k !== "author" && k !== "publisher") visit(x, depth + 1);
  };
  for (const b of blocks) {
    const inner = b.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
    try {
      visit(JSON.parse(inner), 0);
    } catch {
      /* broken JSON-LD is common; skip it */
    }
  }
  return out.join("\n\n");
}

/**
 * Text the page carries but a normal reader throws away: the no-JavaScript copy inside <noscript>
 * (many forums put the whole thread there) and structured data (JSON-LD).
 */
export function hiddenText(html: string): string {
  const parts: string[] = [];
  for (const m of html.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/gi)) {
    const t = htmlToText(m[1]).text;
    if (t.length >= 80) parts.push(t);
  }
  const ld = jsonLdText(html);
  if (ld) parts.push(ld);
  return parts.join("\n\n").trim();
}

/** A Markdown copy the page advertises with <link rel="alternate" type="text/markdown">. */
function markdownLink(html: string, base: string): string | null {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (/rel=["']?alternate/i.test(tag) && /type=["']?text\/(markdown|x-markdown|plain)/i.test(tag)) {
      const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
      if (href) {
        try {
          return new URL(decodeEntities(href), base).toString();
        } catch {
          /* ignore */
        }
      }
    }
  }
  return null;
}

/**
 * Search the HTML as received, including scripts, for a word. Text inside script data is often JSON
 * with escaped quotes and slashes; matches are unescaped and tag-stripped so they read as text.
 */
export function searchRaw(raw: string, find: string, window = 700, max = 6): string[] {
  const unescaped = raw
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[nrt]/g, " ")
    .replace(/\\(["/\\])/g, "$1");
  const hay = unescaped.toLowerCase();
  const needle = find.toLowerCase();
  const hits: string[] = [];
  let i = hay.indexOf(needle);
  let lastEnd = -1;
  while (i >= 0 && hits.length < max) {
    const start = Math.max(0, i - window / 2, lastEnd);
    const end = Math.min(unescaped.length, i + needle.length + window / 2);
    if (end > lastEnd) {
      const t = decodeEntities(unescaped.slice(start, end).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
      if (t) hits.push(t);
      lastEnd = end;
    }
    i = hay.indexOf(needle, i + needle.length);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// The reader
// ---------------------------------------------------------------------------

type Attempt = { way: string; result: string };

const plainOk = (p: PageText | null): p is PageText => !!p && p.checkable;

/**
 * Fetch a page and turn it into text. Never throws: failures come back as not checkable, with a note
 * that lists every way that was tried. The ways, in order, stopping at the first that gives text:
 *  1. The site's plain-data form, for forums and help centres with an open API (Stack Exchange, and the
 *     forum software Discourse, Vanilla and Zendesk), recognised by host or URL shape.
 *  2. The page's HTML.
 *  3. Text hidden in that HTML: the <noscript> copy and structured data.
 *  4. A Markdown copy: the one the page links to, else the same URL plus ".md".
 *  5. Discourse or Vanilla data found by trying, when the page looks like a forum.
 *  6. A headless browser (see browser.ts), unless GUIDE_BROWSER is off.
 * There is no archive step: the Internet Archive refused all our requests in tests on 2026-12-09.
 */
export async function fetchPageText(url: string): Promise<PageText> {
  let u: URL | null = null;
  try {
    u = new URL(url);
  } catch {
    /* handled by the plain read below */
  }
  const attempts: Attempt[] = [];
  const done = (p: PageText, method: ReadMethod, extraNote?: string | null): PageText => {
    const tried = attempts.length > 1 ? ` Tried first: ${attempts.slice(0, -1).map((a) => `${a.way} (${a.result})`).join("; ")}.` : "";
    const note = [extraNote ?? p.note, method === "html" ? null : tried.trim() || null].filter(Boolean).join(" ") || null;
    return { ...p, method, note };
  };

  // 1. Plain data by URL shape.
  if (u && (isKnownForumHost(u.hostname) || hasPlainDataShape(u) || looksLikeDiscourse(u))) {
    const d = await plainData(url, true, attempts);
    if (d) return done(d, "forum_data");
  }

  // 2. The HTML, or a browser render when GUIDE_BROWSER is "always".
  const mode = browserMode();
  let plain: PageText;
  if (mode === "always" && u) {
    const b = await viaBrowser(url, attempts);
    if (plainOk(b)) return done(b, "browser");
    plain = await fetchPlainPage(url);
  } else {
    plain = await fetchPlainPage(url);
  }
  attempts.push({ way: "the page's HTML", result: plain.checkable ? "ok" : shortWhy(plain) });
  if (plain.checkable) return done(plain, "html");
  if (!u) return done(plain, "none");
  const raw = plain.raw ?? "";
  const base = plain.finalUrl ?? url;

  // 3. Forum data on the final URL, when an old link redirected to a forum with an open API.
  // It comes before the hidden text because it carries dates and staff labels.
  let finalU: URL | null = null;
  try {
    finalU = new URL(base);
  } catch {
    /* ignore */
  }
  const forumTried = !!finalU && base !== url && hasPlainDataShape(finalU);
  if (forumTried) {
    const d = await plainData(base, true, attempts);
    if (d) return done({ ...d, url }, "forum_data");
  }

  // 4. Hidden text.
  if (raw) {
    const hidden = hiddenText(raw);
    attempts.push({ way: "text hidden in the HTML (noscript copy, structured data)", result: hidden.length >= MIN_READABLE_CHARS ? "ok" : "none" });
    if (hidden.length >= MIN_READABLE_CHARS) {
      return done({ ...plain, text: hidden, checkable: true }, "hidden_text", "Read from the text the page carries for readers without JavaScript (its noscript copy and structured data).");
    }
  }

  // 5. Markdown copy.
  const md = await viaMarkdown(url, raw, base, attempts);
  if (md) return done(md, "markdown", "Read from the Markdown copy of the page that the site publishes.");

  // 6. Forum data found by trying, when the page looks like a forum.
  if (!forumTried && finalU && (base !== url || /vanilla|discourse/i.test(raw.slice(0, 200_000)))) {
    const d = await plainData(base, true, attempts);
    if (d) return done({ ...d, url }, "forum_data");
  }

  // 7. Browser. Skipped when the server said the page does not exist (404, 410) or needs a login (401):
  // a browser gets the same answer and only costs time. In tests, 0 of 8 pages that gave 404 to the plain
  // read gave text to the browser. A 403 is different: it is often a bot check, which the browser passes.
  if (mode === "fallback") {
    if (plain.status === 404 || plain.status === 410 || plain.status === 401) {
      attempts.push({ way: "a headless browser", result: `skipped, the page returned HTTP ${plain.status}` });
    } else {
      const b = await viaBrowser(url, attempts);
      if (plainOk(b)) return done(b, "browser", "Read with a headless browser, because the plain HTML had no text.");
    }
  }

  const tried = attempts.map((x) => `${x.way} (${x.result})`).join("; ");
  return { ...plain, method: "none", note: `No readable text was found. Tried: ${tried}.` };
}

/**
 * What an error status may mean, for the searcher. Some sites answer 403 for a page that does not exist, so 403 is not
 * read as "blocked" alone (13 December 2026).
 */
const STATUS_MEANING: Record<number, string> = { 403: "the site blocks automated readers, or the page does not exist", 429: "too many requests" };

function shortWhy(p: PageText): string {
  if (p.status && p.status >= 400) return `HTTP ${p.status}${STATUS_MEANING[p.status] ? `, ${STATUS_MEANING[p.status]}` : ""}`;
  if (p.status === null) return p.note ?? "failed";
  return `${p.text.length} characters of text`;
}

async function plainData(url: string, detectDiscourse: boolean, attempts: Attempt[]): Promise<PageText | null> {
  try {
    const d = await plainDataText(url, { detectDiscourse });
    if (d && d.text.length >= 100) {
      attempts.push({ way: "the site's plain-data form", result: "ok" });
      return { url, finalUrl: url, status: 200, title: d.title, text: d.text, checkable: true, note: d.note };
    }
    attempts.push({ way: "the site's plain-data form", result: "none" });
  } catch (e) {
    attempts.push({ way: "the site's plain-data form", result: errText(e) });
  }
  return null;
}

async function viaMarkdown(url: string, raw: string, base: string, attempts: Attempt[]): Promise<PageText | null> {
  const linked = raw ? markdownLink(raw, base) : null;
  let guess: string | null = null;
  try {
    const b = new URL(base);
    if (!/\.[a-z0-9]{1,5}$/i.test(b.pathname) && b.pathname.length > 1) {
      b.pathname = b.pathname.replace(/\/$/, "") + ".md";
      b.hash = "";
      guess = b.toString();
    }
  } catch {
    /* ignore */
  }
  for (const mdUrl of [linked, guess]) {
    if (!mdUrl) continue;
    try {
      const r = await safeGet(mdUrl, "text/markdown,text/plain;q=0.9");
      const ct = r.contentType.toLowerCase();
      const looksHtml = /^\s*<(!doctype|html)/i.test(r.body);
      if (r.status < 400 && !looksHtml && (ct.includes("markdown") || ct.startsWith("text/plain")) && r.body.trim().length >= MIN_READABLE_CHARS) {
        attempts.push({ way: "the site's Markdown copy", result: "ok" });
        return { url, finalUrl: r.finalUrl, status: r.status, title: r.body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? null, text: r.body.trim(), checkable: true, note: null };
      }
    } catch {
      /* try the next */
    }
  }
  attempts.push({ way: "a Markdown copy", result: "none" });
  return null;
}

async function viaBrowser(url: string, attempts: Attempt[]): Promise<PageText | null> {
  try {
    const r = await renderPage(url);
    let { title, text, images } = htmlToText(r.html, r.finalUrl);
    if (text.length < MIN_READABLE_CHARS) {
      const hidden = hiddenText(r.html);
      if (hidden.length > text.length) text = hidden;
    }
    // The status is the first response's. A bot check answers 403 and then lets the browser through, so a 4xx
    // status counts as blocked only when the page that finally loaded still looks like an error or a check.
    const looksBlocked = /just a moment|attention required|access denied|forbidden|prove your humanity|verify you are human|not found|\b40[134]\b/i.test(r.title);
    const blocked = looksBlocked || ((r.status ?? 0) >= 400 && text.length < MIN_READABLE_CHARS);
    const ok = !blocked && text.length >= MIN_READABLE_CHARS;
    attempts.push({ way: "a headless browser", result: ok ? "ok" : blocked ? `blocked${r.status ? `, HTTP ${r.status}` : ""}` : `${text.length} characters of text` });
    return { url, finalUrl: r.finalUrl, status: r.status, title: title ?? r.title ?? null, text: ok ? text : "", checkable: ok, note: null, raw: r.html, images };
  } catch (e) {
    attempts.push({ way: "a headless browser", result: errText(e) });
    return null;
  }
}

async function fetchPlainPage(url: string): Promise<PageText> {
  try {
    const r = await safeGet(url);
    const ct = r.contentType.toLowerCase();
    let title: string | null = null;
    let text: string;
    let images: PageImage[] = [];
    const isHtml = ct.includes("html") || /^\s*<(!doctype|html)/i.test(r.body);
    if (isHtml) {
      ({ title, text, images } = htmlToText(r.body, r.finalUrl));
    } else if (ct.includes("json") || ct.startsWith("text/") || ct === "") {
      text = r.body;
    } else {
      return { url, finalUrl: r.finalUrl, status: r.status, title: null, text: "", checkable: false, note: `Not a text page (${ct}).` };
    }
    let note: string | null = null;
    let checkable = true;
    if (r.status >= 400) {
      checkable = false;
      note = `The page returned HTTP ${r.status}${STATUS_MEANING[r.status] ? ` (${STATUS_MEANING[r.status]})` : ""}.`;
    } else if (text.length < MIN_READABLE_CHARS) {
      checkable = false;
      note = "The page's HTML had almost no readable text.";
    }
    if (r.truncated) note = (note ? note + " " : "") + "Only the first 4 MB were read.";
    return { url, finalUrl: r.finalUrl, status: r.status, title, text, checkable, note, raw: isHtml ? r.body : undefined, images };
  } catch (e) {
    const msg = e instanceof BlockedUrlError ? e.message : `Could not read the page: ${errText(e)}`;
    return { url, finalUrl: null, status: null, title: null, text: "", checkable: false, note: msg };
  }
}

export function errText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError") return "timed out";
    const cause = (e as { cause?: { code?: string } }).cause;
    return cause?.code ? `${e.message} (${cause.code})` : e.message;
  }
  return String(e);
}

/** Canonical form of a URL for cache keys: no fragment, no trailing slash. */
export function urlKey(u: string): string {
  try {
    const url = new URL(u.trim());
    url.hash = "";
    let s = url.toString();
    if (s.endsWith("/") && url.pathname !== "/") s = s.slice(0, -1);
    return s.replace(/^http:/, "https:").replace("://www.", "://");
  } catch {
    return u.trim();
  }
}
