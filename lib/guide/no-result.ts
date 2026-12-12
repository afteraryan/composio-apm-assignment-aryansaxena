/**
 * What the "nothing found" card shows from a saved record whose outcome is provider_not_found: the near matches and
 * what to check next. Pure and free of server code, so the run page can build it in the browser from
 * /api/guides/<slug> and the guide page on the server.
 */
import type { Guide } from "./schema";

export type NextItem = { title: string; ask: string | null; look: string | null };

export type NoResultData = {
  /** Real apps with a similar name, from the writer's structured field. Empty when it gave none. */
  similar: { name: string; website: string | null; why: string }[];
  /** At most three things to check next. */
  next: NextItem[];
};

const clean = (s: string) => s.trim().replace(/\.+$/, "");
const aboutComposio = (s: string) => /composio/i.test(s);

export function noResultOf(g: Guide): NoResultData {
  const similar = (g.providerFound?.similar ?? []).filter((s) => s.name.trim()).slice(0, 3);
  // Open questions first (each names who to ask and where to look), then the steps meant for the person. The Composio
  // question is answered elsewhere on the page.
  const questions: NextItem[] = g.couldNotVerify
    .filter((q) => !aboutComposio(q.question))
    .map((q) => ({ title: q.question.trim(), ask: q.whoToAsk ? clean(q.whoToAsk) : null, look: q.whereToLook ? clean(q.whereToLook) : null }));
  const steps: NextItem[] = questions.length < 3 ? g.steps.filter((s) => s.owner === "you" && !aboutComposio(s.title)).map((s) => ({ title: s.title.trim(), ask: null, look: null })) : [];
  return { similar, next: [...steps, ...questions].slice(0, 3) };
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
const clock = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
};

/** The name for the heading: what the person typed, unless it was a web address, then the name the run used. */
export function shownName(typed: string | null | undefined, name: string): string {
  const t = (typed ?? "").trim();
  if (!t || /^https?:\/\/|^www\.|\.[a-z]{2,}(\/|$)/i.test(t)) return name;
  return t;
}

/** What a finished run did, from its own counts: "6 agents ran 18 searches and read 6 pages in 1:23." */
export function runSentence(c: { agents: number; searches: number; pages: number; took: number }): string {
  const who = c.agents > 0 ? n(c.agents, "agent", "agents") : "The research";
  const did = [c.searches > 0 ? `ran ${n(c.searches, "search", "searches")}` : null, c.pages > 0 ? `read ${n(c.pages, "page", "pages")}` : null].filter(Boolean);
  return did.length ? `${who} ${did.join(" and ")} in ${clock(c.took)}.` : `${who} looked for it for ${clock(c.took)}.`;
}
