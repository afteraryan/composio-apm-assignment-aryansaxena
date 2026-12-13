/**
 * Activity alerts to the owner's phone: a new guide was requested, a guide finished or failed, a visitor was refused.
 * They use the same sender as the spend alerts and are sent only on the server, with NTFY_TOPIC set, and unless
 * NTFY_ACTIVITY is 0 or off. They are fire and forget: a failing sender is logged and never affects a run or a request.
 * The only visitor detail in a message is a short tag (the first 6 characters of the hashed visitor id).
 */
import { isDeployed } from "./config";
import type { Notifier } from "./notify";

export function activityEnabled(): boolean {
  if (!isDeployed() || !process.env.NTFY_TOPIC) return false;
  const v = (process.env.NTFY_ACTIVITY ?? "").trim().toLowerCase();
  return v !== "0" && v !== "off";
}

/** Send without waiting and without ever throwing. */
export function sendActivity(notify: Notifier, title: string, body: string): void {
  if (!activityEnabled()) return;
  try {
    void Promise.resolve(notify(title, body)).catch((e) => console.warn("[alert] activity alert failed", e));
  } catch (e) {
    console.warn("[alert] activity alert failed", e);
  }
}

export const visitorTag = (visitor: string | null, admin: boolean): string => (admin ? "admin" : visitor ? visitor.slice(0, 6) : "unknown");

/** What the spend page shows in the Visitor column: the first 6 characters of the hashed id, or "admin", "local" or "n/a". */
export const entryVisitorLabel = (visitor: string | null): string => (visitor ? visitor.slice(0, 6) : "n/a");

export function ordinal(n: number): string {
  const r = n % 100;
  if (r >= 11 && r <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

const money = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  return m > 0 ? `${m} min ${total % 60} s` : `${total} s`;
}

export function startedText(p: { name: string; tag: string; admin: boolean; visitorCount?: number; serverLeft?: number; serverPerDay?: number; serverMax?: number; queuedBehind?: number }): [string, string] {
  let body = `${p.name}. Requested by ${p.admin ? "admin" : `visitor ${p.tag}`}`;
  if (!p.admin && p.visitorCount !== undefined) body += ` (their ${ordinal(p.visitorCount)} new guide today)`;
  body += ".";
  if (p.queuedBehind !== undefined) body += p.queuedBehind === 0 ? " Waiting for a free slot, next in line." : ` Queued behind ${p.queuedBehind} other ${p.queuedBehind === 1 ? "guide" : "guides"}.`;
  if (!p.admin && p.serverLeft !== undefined && p.serverPerDay !== undefined && p.serverMax !== undefined && Number.isFinite(p.serverLeft)) {
    body += ` ${p.serverLeft} new ${p.serverLeft === 1 ? "guide" : "guides"} left on the server (${p.serverPerDay} are added each day, up to ${p.serverMax}).`;
  }
  return ["New guide requested", body];
}

export function finishedText(p: {
  name: string;
  ok: boolean;
  status?: string;
  error?: string;
  durationMs: number;
  costUsd: number;
  totalUsd?: number;
  capUsd?: number;
}): [string, string] {
  const cost = `estimated cost ${money(Math.round(p.costUsd * 100) / 100)}`;
  const total = p.totalUsd !== undefined && p.capUsd !== undefined ? ` Estimated total so far ${money(Math.round(p.totalUsd * 100) / 100)} of ${money(p.capUsd)}.` : "";
  if (!p.ok) {
    const err = (p.error ?? "unknown error").replace(/\s+/g, " ").trim();
    const short = err.length > 200 ? `${err.slice(0, 197)}...` : err;
    return ["Guide failed", `${p.name}: failed after ${formatDuration(p.durationMs)}, ${cost}. Error: ${short}${total}`];
  }
  const word = p.status === "complete" ? "complete" : p.status === "incomplete" ? "incomplete" : p.status === "no_oauth" ? "complete, no OAuth needed" : p.status === "oauth_unknown" ? "complete, OAuth unknown" : (p.status ?? "complete");
  return ["Guide finished", `${p.name}: ${word} in ${formatDuration(p.durationMs)}, ${cost}.${total}`];
}

export type RefusalKind = "visitor daily limit" | "server daily limit" | "spending cap" | "search limit" | "queue full";
export const REFUSAL_WINDOW_MS = 10 * 60 * 1000;
const lastRefusal = new Map<RefusalKind, number>();
export const resetRefusalAlerts = (): void => lastRefusal.clear();

/** One refusal alert per limit kind per 10 minutes for the whole server (in memory). */
export function refusalAlert(notify: Notifier, kind: RefusalKind, visitor: string | null, now: number = Date.now()): void {
  if (!activityEnabled()) return;
  const last = lastRefusal.get(kind);
  if (last !== undefined && now - last < REFUSAL_WINDOW_MS) return;
  lastRefusal.set(kind, now);
  sendActivity(notify, "A visitor was refused", `Refused by the ${kind}. Visitor ${visitorTag(visitor, false)}.`);
}
