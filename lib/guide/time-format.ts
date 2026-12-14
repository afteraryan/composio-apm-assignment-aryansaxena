/**
 * The total time to a moment (work plus wait) as a short range for the sidebar: minutes or hours when short,
 * days when under two weeks, weeks beyond that. A wait with no figure gives "More than ...".
 */
import type { Milestone, TimeRange } from "./schema";

const MIN: Record<TimeRange["unit"], number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };

function unitFor(maxMinutes: number): { unit: string; size: number } {
  if (maxMinutes <= 120) return { unit: "min", size: 1 };
  if (maxMinutes < 2 * 1440) return { unit: "hours", size: 60 };
  if (maxMinutes < 14 * 1440) return { unit: "days", size: 1440 };
  return { unit: "weeks", size: 10080 };
}

const round = (v: number) => (v < 10 ? Math.round(v * 2) / 2 : Math.round(v));

/**
 * The short value shown for a moment: the agent's own short text when it wrote one (it keeps vague phrases such as
 * "Several weeks" as the sources put them), else a range computed from the numbers. note is kept for callers; always null.
 */
export function totalTimeParts(m: Milestone | null | undefined): { value: string; note: string | null } | null {
  if (!m) return null;
  // No provider wait: the time is just the hands-on work, computed from the numbers.
  if (m.wait === null) {
    const v = totalTime(m);
    return v ? { value: v, note: null } : null;
  }
  if (m.short && m.short.trim()) return { value: m.short.trim(), note: null };
  const v = totalTime(m);
  return v ? { value: v, note: null } : null;
}

/** The longest total time to a moment in minutes, for sorting guides; null when it is not known. */
export function totalMaxMinutes(m: Milestone | null | undefined): number | null {
  if (!m) return null;
  if (m.wait && m.wait.min === null && m.wait.max === null) return null;
  const work = (m.work.max ?? m.work.min ?? 0) * MIN[m.work.unit];
  const wait = m.wait ? (m.wait.max ?? m.wait.min ?? 0) * MIN[m.wait.unit] : 0;
  return work + wait;
}

export function totalTime(m: Milestone | null | undefined): string | null {
  if (!m) return null;
  const workMin = (m.work.min ?? m.work.max ?? 0) * MIN[m.work.unit];
  const workMax = (m.work.max ?? m.work.min ?? 0) * MIN[m.work.unit];
  if (m.wait && m.wait.min === null && m.wait.max === null) {
    // A wait with no figure and no words from the agent: the honest value is "Unknown".
    return "Unknown";
  }
  const lo = workMin + (m.wait ? (m.wait.min ?? m.wait.max ?? 0) * MIN[m.wait.unit] : 0);
  const hi = workMax + (m.wait ? (m.wait.max ?? m.wait.min ?? 0) * MIN[m.wait.unit] : 0);
  const { unit, size } = unitFor(hi);
  const a = round(lo / size) || (unit === "min" ? 1 : 0.5);
  const b = round(hi / size);
  return a === b ? `About ${b} ${unit}` : `${a} to ${b} ${unit}`;
}
