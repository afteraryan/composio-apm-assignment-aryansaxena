/**
 * Which "video" and "video_failed" events the walkthrough sends, and when (Goibibo, 13 December 2026).
 *
 * One browser records the whole walkthrough. That recording is only the source of each method's clip:
 *  - when the browser closes, nothing is announced (the live picture's own "live_end" events are sent as before);
 *  - each method's clip is announced as soon as it is cut (cutNotice);
 *  - after the cutting, the whole recording is announced under the primary method only when it is kept: no clip at all could be
 *    cut and the primary method acted. Otherwise it is deleted, so an event pointing to it would point to a missing file.
 * A method that acted but will get no video is told so, so the page never waits for one.
 */
import { PLAYERS } from "../guide/walkthrough";

export type Clip = { file: string; durationMs: number; bytes: number };
export type VideoNotice = ({ type: "video"; method: string } & Clip) | { type: "video_failed"; method: string };

/** The event for one method's cut. A failed cut of the primary method waits: the whole recording may still stand in for it. */
export function cutNotice(method: string, clip: Clip | null): VideoNotice | null {
  if (clip) return { type: "video", method, ...clip };
  return method === PLAYERS.primary ? null : { type: "video_failed", method };
}

/** The whole recording is kept, as the primary method's video, only when nothing could be cut from it and the primary method acted. */
export const keepWhole = (o: { whole: boolean; clips: number; signUpActed: boolean }) => o.whole && o.clips === 0 && o.signUpActed;

/**
 * The events sent after the cutting.
 * `recorded`: the browser was used, so a recording was expected. `whole`: the recording, or null when none was made.
 * `cuts`: each method's cut, in order. `acted`: the methods with actions of their own (playerOf names).
 */
export function afterCuts(o: { recorded: boolean; whole: Clip | null; cuts: { method: string; clip: Clip | null }[]; acted: string[] }): VideoNotice[] {
  if (!o.recorded) return [];
  if (!o.whole) return o.acted.map((method) => ({ type: "video_failed", method }));
  const signUpActed = o.acted.includes(PLAYERS.primary);
  const clips = o.cuts.filter((c) => c.clip).length;
  if (keepWhole({ whole: true, clips, signUpActed })) return [{ type: "video", method: PLAYERS.primary, ...o.whole }];
  const own = o.cuts.find((c) => c.method === PLAYERS.primary);
  return signUpActed && !own?.clip ? [{ type: "video_failed", method: PLAYERS.primary }] : [];
}

/** Every video event of one walkthrough, in the order the stage sends them. */
export function videoNotices(o: Parameters<typeof afterCuts>[0]): VideoNotice[] {
  return [...o.cuts.flatMap((c) => cutNotice(c.method, c.clip) ?? []), ...afterCuts(o)];
}
