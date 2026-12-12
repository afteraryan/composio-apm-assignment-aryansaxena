/**
 * Plain-data versions of forum pages, for forums whose pages the generic reader (HTML, then a browser) cannot read
 * well. Discourse, Vanilla and Zendesk are forum software used by many sites, recognised by URL shape or by what
 * the site answers, never by host name. Stack Exchange is the one single site kept: its pages refuse automated
 * readers. GitHub, Hacker News and Reddit pages had rules here once; tests on 2026-12-09 showed the plain HTML
 * reads GitHub and Hacker News fully (text, dates, roles), and Reddit refuses both its data form and the browser,
 * so those rules were removed.
 *
 * Output is text: one block per post with the author, the author's role if given, the date and the body, so a quote
 * can still be checked by code against the text. Everything goes through safeGet (public http and https only,
 * timeouts, size caps), and the content is untrusted data.
 */
import { htmlToText, safeGet } from "./web";

export type PlainData = { title: string | null; text: string; note: string };

const MAX_TEXT = 300_000;
const GH_API = "https://api.github.com";

const day = (iso: string | number | null | undefined): string => {
  if (iso === null || iso === undefined) return "undated";
  const d = typeof iso === "number" ? new Date(iso * 1000) : new Date(iso);
  return Number.isNaN(d.getTime()) ? "undated" : d.toISOString().slice(0, 10);
};
const body = (html: string | undefined | null) => htmlToText(html ?? "").text;
const post = (n: number, who: string, role: string | null, date: string, text: string) =>
  `[Post ${n}] ${who}${role ? ` (${role})` : ""}, ${date}:\n${text}`;

async function getJson(url: string): Promise<{ json: unknown; headers?: never; status: number } | null> {
  const r = await safeGet(url, "application/json");
  if (r.status >= 400 || !/json/i.test(r.contentType) && !/^\s*[[{]/.test(r.body)) return null;
  try {
    return { json: JSON.parse(r.body), status: r.status };
  } catch {
    return null;
  }
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---------------------------------------------------------------- Discourse

/** Known by trying: a Discourse forum answers the same URL plus .json with a post_stream or topic list. */
async function discourse(u: URL): Promise<PlainData | null> {
  const origin = u.origin;
  const topic = u.pathname.match(/^\/t\/(?:[^/]+\/)?(\d+)(?:\/\d+)?(?:\.md|\.json)?\/?$/);
  if (topic) {
    const r = await getJson(`${origin}/t/${topic[1]}.json`);
    const j = r?.json as Obj | undefined;
    if (!j?.post_stream?.posts) return null;
    const posts: Obj[] = [...j.post_stream.posts];
    const have = new Set(posts.map((p) => p.id));
    const rest: number[] = (j.post_stream.stream ?? []).filter((id: number) => !have.has(id)).slice(0, 40);
    for (let i = 0; i < rest.length; i += 20) {
      const q = rest.slice(i, i + 20).map((id) => `post_ids[]=${id}`).join("&");
      const more = (await getJson(`${origin}/t/${topic[1]}/posts.json?${q}`).catch(() => null))?.json as Obj | undefined;
      posts.push(...(more?.post_stream?.posts ?? []));
    }
    const blocks = posts.map((p) =>
      post(p.post_number, p.username ?? "unknown", p.staff || p.admin || p.moderator ? "staff" : "not staff", day(p.created_at), body(p.cooked)),
    );
    const more = (j.post_stream.stream?.length ?? posts.length) - posts.length;
    return {
      title: j.title ?? j.fancy_title ?? null,
      text: `Topic: ${j.title}\nCreated: ${day(j.created_at)}\n\n${blocks.join("\n\n")}${more > 0 ? `\n\n[${more} later posts not shown]` : ""}`,
      note: "Read through the Discourse plain-data version (.json). Each post shows the author, whether the author is forum staff, and the date.",
    };
  }
  let jsonUrl: string | null = null;
  if (u.pathname.startsWith("/search")) jsonUrl = `${origin}/search.json${u.search}`;
  else if (/^\/(c|tag|tags|latest|top|categories)(\/|$)/.test(u.pathname)) jsonUrl = `${origin}${u.pathname.replace(/\/$/, "")}.json${u.search}`;
  if (!jsonUrl) return null;
  const j = (await getJson(jsonUrl))?.json as Obj | undefined;
  if (!j) return null;
  const lines: string[] = [];
  const list: Obj[] = j.topic_list?.topics ?? j.topics ?? [];
  for (const t of list.slice(0, 40)) lines.push(`- ${t.title} (${day(t.created_at)}, ${t.posts_count ?? "?"} posts): ${origin}/t/${t.slug}/${t.id}`);
  for (const p of (j.posts ?? []).slice(0, 40) as Obj[]) lines.push(`- Post by ${p.username ?? "unknown"}, ${day(p.created_at)}, topic ${p.topic_id}: ${p.blurb ?? ""}`);
  if (lines.length === 0) return null;
  return { title: null, text: `Topics and matches (open a topic URL to read its posts):\n${lines.join("\n")}`, note: "Read through the Discourse plain-data version (.json)." };
}

// ------------------------------------------------------------ Stack Exchange

function stackSite(host: string): string | null {
  if (host === "stackoverflow.com") return "stackoverflow";
  if (host === "superuser.com" || host === "serverfault.com" || host === "askubuntu.com") return host.replace(".com", "");
  const m = host.match(/^([a-z0-9-]+)\.stackexchange\.com$/);
  return m ? m[1] : null;
}

async function stack(u: URL): Promise<PlainData | null> {
  const site = stackSite(u.hostname.replace(/^www\./, ""));
  const q = u.pathname.match(/^\/(?:questions|q)\/(\d+)/);
  if (!site || !q) return null;
  const f = "withbody";
  const qr = (await getJson(`https://api.stackexchange.com/2.3/questions/${q[1]}?site=${site}&filter=${f}`))?.json as Obj | undefined;
  const item = qr?.items?.[0];
  if (!item) return null;
  const ar = ((await getJson(`https://api.stackexchange.com/2.3/questions/${q[1]}/answers?site=${site}&filter=${f}&pagesize=30&sort=votes`).catch(() => null))?.json ?? {}) as Obj;
  const who = (o: Obj) => `${o.owner?.display_name ?? "unknown"}`;
  const blocks = [post(1, who(item), "question author", day(item.creation_date), body(item.body))];
  (ar.items ?? []).forEach((a: Obj, i: number) => blocks.push(post(i + 2, who(a), a.is_accepted ? "answer, accepted" : "answer", day(a.creation_date), body(a.body))));
  return {
    title: item.title ?? null,
    text: `Question: ${body(item.title)}\n\n${blocks.join("\n\n")}`,
    note: "Read through the Stack Exchange public API. Each post shows the author and the date. No provider staff role is given.",
  };
}

// ------------------------------------------------------------------- Vanilla

/**
 * Vanilla forums publish an open API at /api/v2. Each author may have a forum label (a rank or a role badge).
 * Labels with these general words are marked as staff; any other label is shown as it is, unmarked, so the
 * agent can judge a company's own badge name itself.
 */
const STAFF_WORDS = /moderator|staff|admin|employee|team member|developer (advocate|relations)|community manager|support (agent|engineer|team)/i;
const labelRole = (label: string | null) =>
  label ? (STAFF_WORDS.test(label) ? `staff, forum label "${label}"` : `forum label "${label}"`) : "no forum label";

export function vanillaIds(u: URL): { discussion?: string; comment?: string } | null {
  const c = u.pathname.match(/\/discussion\/comment\/(\d+)/);
  if (c) return { comment: c[1] };
  const d = u.pathname.match(/\/discussion\/(\d+)(?:\/|$)/);
  return d ? { discussion: d[1] } : null;
}

async function vanilla(u: URL): Promise<PlainData | null> {
  const ids = vanillaIds(u);
  if (!ids) return null;
  const api = `${u.origin}/api/v2`;
  let discussionId = ids.discussion;
  if (!discussionId && ids.comment) {
    const c = (await getJson(`${api}/comments/${ids.comment}`))?.json as Obj | undefined;
    discussionId = c?.discussionID ? String(c.discussionID) : undefined;
  }
  if (!discussionId) return null;
  const d = (await getJson(`${api}/discussions/${discussionId}?expand=insertUser`))?.json as Obj | undefined;
  if (!d?.discussionID) return null;
  const comments = ((await getJson(`${api}/comments?discussionID=${discussionId}&limit=100&expand=insertUser`).catch(() => null))?.json ?? []) as Obj[];
  const labels = new Map<number, string | null>();
  const labelOf = async (o: Obj): Promise<string | null> => {
    const id = Number(o.insertUserID);
    if (o.insertUser?.label !== undefined) return o.insertUser.label ? htmlToText(String(o.insertUser.label)).text : null;
    if (!labels.has(id)) {
      const user = (await getJson(`${api}/users/${id}`).catch(() => null))?.json as Obj | undefined;
      labels.set(id, user?.label ? htmlToText(String(user.label)).text : null);
    }
    return labels.get(id) ?? null;
  };
  const blocks = [post(1, d.insertUser?.name ?? `user ${d.insertUserID}`, labelRole(await labelOf(d)), day(d.dateInserted), body(d.body))];
  for (const [i, c] of (Array.isArray(comments) ? comments : []).entries()) {
    blocks.push(post(i + 2, c.insertUser?.name ?? `user ${c.insertUserID}`, labelRole(await labelOf(c)), day(c.dateInserted), body(c.body)));
  }
  return {
    title: d.name ?? null,
    text: `Topic: ${d.name}\nCreated: ${day(d.dateInserted)}\n\n${blocks.join("\n\n")}`,
    note: "Read through the forum's open API (Vanilla /api/v2). Each post shows the author, whether the forum labels the author as staff, and the date.",
  };
}

// ------------------------------------------------------------------- Zendesk

/** Zendesk help centres (/hc/...) publish articles and community posts at /api/v2, even when the page itself blocks automated readers. */
export function zendeskIds(u: URL): { kind: "article" | "post"; id: string; locale: string | null } | null {
  const m = u.pathname.match(/^\/hc\/(?:([a-z]{2}(?:-[a-z]{2,4})?)\/)?(articles|community\/posts)\/(\d+)/i);
  if (!m) return null;
  return { kind: m[2] === "articles" ? "article" : "post", id: m[3], locale: m[1] ?? null };
}

async function zendesk(u: URL): Promise<PlainData | null> {
  const z = zendeskIds(u);
  if (!z) return null;
  const api = `${u.origin}/api/v2`;
  if (z.kind === "article") {
    const j = (await getJson(`${api}/help_center/${z.locale ? `${z.locale}/` : ""}articles/${z.id}.json`))?.json as Obj | undefined;
    const a = j?.article;
    if (!a) return null;
    return {
      title: a.title ?? null,
      text: `Article: ${a.title}\nCreated: ${day(a.created_at)}\nLast edited: ${day(a.edited_at ?? a.updated_at)}\n\n${body(a.body)}`,
      note: "Read through the help centre's open API (Zendesk /api/v2). The article dates come from that data.",
    };
  }
  const p = ((await getJson(`${api}/community/posts/${z.id}.json`))?.json as Obj | undefined)?.post;
  if (!p) return null;
  const cs = (((await getJson(`${api}/community/posts/${z.id}/comments.json?per_page=100`).catch(() => null))?.json ?? {}) as Obj).comments ?? [];
  const blocks = [post(1, `user ${p.author_id}`, "post author", day(p.created_at), `${p.title}\n${body(p.details)}`)];
  (cs as Obj[]).forEach((c, i) => blocks.push(post(i + 2, `user ${c.author_id}`, c.official ? "staff (official answer)" : "not marked staff", day(c.created_at), body(c.body))));
  return {
    title: p.title ?? null,
    text: blocks.join("\n\n"),
    note: "Read through the help centre's open API (Zendesk /api/v2). Comments the provider marked as official show as staff.",
  };
}

// ---------------------------------------------------------------------- entry

/** Hosts whose pages are always read through plain data when possible: only Stack Exchange sites. */
export function isKnownForumHost(host: string): boolean {
  return stackSite(host.replace(/^www\./, "")) !== null;
}

/** URL shapes of forums and help centres with an open API, worth trying before the page itself. */
export function hasPlainDataShape(u: URL): boolean {
  return vanillaIds(u) !== null || zendeskIds(u) !== null;
}

/** Looks like a Discourse path, worth trying by detection when the normal read fails. */
export function looksLikeDiscourse(u: URL): boolean {
  return /^\/(t|c|tag|tags|latest|top|categories)(\/|$)/.test(u.pathname) || u.pathname.startsWith("/search");
}

/**
 * Try the plain-data form. Returns null when the page has none. Rate limits and errors come back as a thrown message
 * so the reader can report them. Content is untrusted data.
 */
export async function plainDataText(url: string, opts: { detectDiscourse: boolean }): Promise<PlainData | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "");
  let r: PlainData | null = null;
  if (stackSite(host)) r = await stack(u);
  else if (zendeskIds(u)) r = await zendesk(u).catch(() => null);
  else if (vanillaIds(u)) r = await vanilla(u).catch(() => null);
  else if (opts.detectDiscourse && looksLikeDiscourse(u)) r = await discourse(u).catch(() => null);
  if (r && r.text.length > MAX_TEXT) r = { ...r, text: r.text.slice(0, MAX_TEXT) };
  return r;
}

// ------------------------------------------------------------------ search

export type ForumHit = { title: string; url: string; date: string; author: string | null; role: string | null; snippet: string };
export type ForumSearch = { platform: string; hits: ForumHit[]; note: string };

const snip = (html: string | null | undefined, n = 300) => {
  const t = htmlToText(html ?? "").text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}...` : t;
};

/**
 * Search inside one forum, help centre or developer Q&A site, through its own search.
 * `site` is any URL or host on that site. Tries the known platforms in turn. Returns null when the
 * site has no open search this code knows. Every hit URL can be opened with read_page.
 */
export async function searchForum(site: string, query: string): Promise<ForumSearch | null> {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "");
  const q = encodeURIComponent(query);

  if (stackSite(host)) {
    const j = (await getJson(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${q}&site=${stackSite(host)}&pagesize=20`))?.json as Obj | undefined;
    const hits = ((j?.items ?? []) as Obj[]).map((i) => ({ title: body(i.title), url: i.link, date: day(i.creation_date), author: i.owner?.display_name ?? null, role: i.is_answered ? "has answers" : "no answers yet", snippet: "" }));
    return { platform: "Stack Exchange", hits, note: "Stack Exchange search. Open a question with read_page to see answers and dates." };
  }
  if (host === "github.com") {
    const m = u.pathname.match(/^\/([^/]+)\/([^/]+)/);
    const scope = m ? `+repo:${m[1]}/${m[2]}` : "";
    const r = await safeGet(`${GH_API}/search/issues?q=${q}${scope}&per_page=20`, "application/vnd.github+json");
    if (r.status === 403 || r.status === 429) throw new Error("GitHub rate limit reached for unauthenticated requests. Try later.");
    if (r.status >= 400) return null;
    const hits = ((JSON.parse(r.body).items ?? []) as Obj[]).map((i) => ({ title: i.title, url: i.html_url, date: day(i.created_at), author: i.user?.login ?? null, role: i.author_association ?? null, snippet: snip(i.body ?? "", 200) }));
    return { platform: "GitHub issues", hits, note: "GitHub issue search. Open an issue with read_page for every comment." };
  }
  if (host === "news.ycombinator.com" || host === "hn.algolia.com") {
    const j = (await getJson(`https://hn.algolia.com/api/v1/search?query=${q}&hitsPerPage=20`))?.json as Obj | undefined;
    const hits = ((j?.hits ?? []) as Obj[]).map((h) => ({ title: h.title ?? h.story_title ?? "(comment)", url: `https://news.ycombinator.com/item?id=${h.objectID}`, date: day(h.created_at), author: h.author ?? null, role: null, snippet: snip(h.comment_text ?? h.story_text ?? "", 300) }));
    return { platform: "Hacker News", hits, note: "Hacker News search (Algolia)." };
  }

  // Platforms found by trying their search endpoint on the site's own origin.
  const origin = u.origin;
  const vanillaHits = await getJson(`${origin}/api/v2/search?query=${q}&limit=25&expand=insertUser`).catch(() => null);
  if (Array.isArray(vanillaHits?.json)) {
    const hits = (vanillaHits!.json as Obj[]).map((x) => {
      const label = x.insertUser?.label ? htmlToText(String(x.insertUser.label)).text : null;
      return { title: x.name ?? "", url: String(x.url ?? "").split("?")[0], date: day(x.dateInserted), author: x.insertUser?.name ?? null, role: label ? labelRole(label) : null, snippet: snip(x.body) };
    });
    return { platform: "Vanilla forum", hits, note: "The forum's own search (Vanilla /api/v2/search). It searches the whole community, so ignore results about unrelated products." };
  }
  const zd = await getJson(`${origin}/api/v2/help_center/articles/search.json?query=${q}&per_page=15`).catch(() => null);
  const zdPosts = await getJson(`${origin}/api/v2/help_center/community_posts/search.json?query=${q}&per_page=15`).catch(() => null);
  const zdA = ((zd?.json as Obj | undefined)?.results ?? []) as Obj[];
  const zdP = ((zdPosts?.json as Obj | undefined)?.results ?? []) as Obj[];
  if (zd?.json && (zd.json as Obj).results) {
    const hits = [
      ...zdA.map((a) => ({ title: a.title ?? a.name ?? "", url: a.html_url, date: day(a.edited_at ?? a.updated_at ?? a.created_at), author: null, role: "help centre article", snippet: snip(a.snippet ?? a.body, 250) })),
      ...zdP.map((p) => ({ title: p.title ?? "", url: p.html_url, date: day(p.created_at), author: null, role: "community post", snippet: snip(p.details, 250) })),
    ];
    return { platform: "Zendesk help centre", hits, note: "The help centre's own search (Zendesk /api/v2). Articles are the provider's own help pages." };
  }
  const dj = await getJson(`${origin}/search.json?q=${q}`).catch(() => null);
  const dObj = dj?.json as Obj | undefined;
  if (dObj && (Array.isArray(dObj.posts) || Array.isArray(dObj.topics))) {
    const topics = new Map<number, Obj>(((dObj.topics ?? []) as Obj[]).map((t) => [t.id, t]));
    const hits = ((dObj.posts ?? []) as Obj[]).slice(0, 25).map((p) => {
      const t = topics.get(p.topic_id);
      return { title: t?.title ?? `topic ${p.topic_id}`, url: `${origin}/t/${t?.slug ?? "-"}/${p.topic_id}`, date: day(p.created_at), author: p.username ?? null, role: null, snippet: p.blurb ?? "" };
    });
    return { platform: "Discourse forum", hits, note: "The forum's own search (Discourse /search.json). Open a topic with read_page to see staff flags and dates." };
  }
  return null;
}
