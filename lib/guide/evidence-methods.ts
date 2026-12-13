/**
 * "What our agent saw" on the evidence page: one block per method the walkthrough tried, in the run page's order
 * (the primary method, Create by code, Browser, then the alternate methods). Each block has its status chip, its video when
 * one was saved, the create-by-code request and answer, and its key moments: the screenshots of calls code marked
 * with a key (call.key).
 *
 * Each block (not each picture) has one proof number, after the guide's own numbers, so the guide page can link to it.
 * Pure: the same guide always gives the same blocks.
 */
import type { Guide } from "./schema";
import { PLAYERS, methodStatuses, playerOf, type LoggedCall, type MethodStatus } from "./walkthrough";
import { stopTextOf } from "./signup-view";
import { EMPTY_WALK, keyOf, pageMessages, walkView } from "../run-view/walkthrough";

export type KeyMoment = {
  /** The call id, for example "s7". */
  id: string;
  /** Screenshot file name: the "after" picture when the call has one, else its screenshot. */
  shot: string;
  /** The key code marked, for example "Email verified". */
  key: string;
  /** One muted line: what the page said, or where code stopped the agent. Empty when there is nothing to say. */
  note: string;
  /** Where the moment is in the method's video, in milliseconds, from the video's own moments; null when unknown. */
  atMs: number | null;
};

export type MethodBlock = {
  /** The proof number, after the guide's own. */
  n: number;
  /** 1, 2, 3 ... in block order: "Method 1". */
  index: number;
  name: string;
  status: MethodStatus | null;
  /** The method's saved video (a file name that passed VIDEO_FILE), or null. */
  video: { file: string; durationMs: number | null } | null;
  /** Create by code: the request and the provider's answer, one text per call. Empty for other methods. */
  code: string[];
  moments: KeyMoment[];
};

/** The note under a key moment: for sign-up calls, where code stopped the agent, else what the page said. */
function noteOf(c: LoggedCall, player: string): string {
  if (player !== PLAYERS.primary) return "";
  const stop = stopTextOf(c);
  return stop ? `A person is needed here: ${stop}.` : pageMessages(c);
}

/** Where each key moment is in a method's video: guide.walkthrough.videos[].moments, read with care. By call id. */
export function videoMoments(videos: unknown, method: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(videos)) return out;
  for (const v of videos) {
    const o = v as { method?: unknown; moments?: unknown } | null;
    if (!o || typeof o.method !== "string" || o.method.trim() !== method || !Array.isArray(o.moments)) continue;
    for (const m of o.moments) {
      const x = m as { callId?: unknown; atMs?: unknown } | null;
      if (x && typeof x.callId === "string" && typeof x.atMs === "number" && Number.isFinite(x.atMs) && x.atMs >= 0 && !out.has(x.callId)) out.set(x.callId, x.atMs);
    }
  }
  return out;
}

/** The method blocks of a guide's walkthrough, numbered from `firstN`; empty when the guide has no walkthrough. */
export function methodBlocks(g: Pick<Guide, "steps" | "registration" | "walkthrough">, firstN: number): MethodBlock[] {
  const w = g.walkthrough;
  if (!w) return [];
  const statuses = methodStatuses({ registration: g.registration ?? null, walkthrough: w });
  const videos = (w as { videos?: unknown }).videos;
  // A method's video is only its own (by method name): an agent-named method with none shows none.
  const view = walkView(EMPTY_WALK, { saved: w, steps: g.steps, statuses, videos });
  const calls = [...(w.signUp?.calls ?? []), ...w.calls];
  return (view?.players ?? []).map((p, i) => {
    const media = p.media?.kind === "video" && p.media.file ? { file: p.media.file, durationMs: p.media.durationMs } : null;
    // Code's registration request and answer, in the block of the method it was sent for (13 December 2026 on), or in
    // the Create by code block when code sent it with no method.
    const code = p.frames.filter((f) => p.id === PLAYERS.create_by_code || f.byCode).map((f) => f.output).filter((o): o is string => !!o);
    const at = media ? videoMoments(videos, p.id) : new Map<string, number>();
    const moments = calls.flatMap((c): KeyMoment[] => {
      if (playerOf(c) !== p.id) return [];
      const key = keyOf(c);
      const shot = c.after ?? c.screenshot ?? null;
      return key && shot ? [{ id: c.id, shot, key, note: noteOf(c, p.id), atMs: at.get(c.id) ?? null }] : [];
    });
    return { n: firstN + i, index: i + 1, name: p.id, status: p.status, video: media, code, moments };
  });
}

/** The proof number of a method's block, or null when it has none. */
export const blockNumber = (blocks: MethodBlock[], name: string): number | null => blocks.find((b) => b.name === name)?.n ?? null;
