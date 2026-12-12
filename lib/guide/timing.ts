/**
 * Checks on the agent's two moments (ready to test, ready to launch). Code never changes the numbers; it only
 * reports where they contradict other numbers the same agent wrote, so the problem is visible.
 */
import type { Guide, TimeRange } from "./schema";

const MINUTES: Record<TimeRange["unit"], number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
const maxMinutes = (r: TimeRange | null | undefined): number | null => (r && r.max !== null ? r.max * MINUTES[r.unit] : null);
const show = (r: TimeRange) => (r.min === r.max ? `${r.max} ${r.unit}` : `${r.min ?? "?"} to ${r.max ?? "?"} ${r.unit}`);

type MomentsAndSteps = {
  timing?: { launch: { cases?: { when: string; time: string }[] }; test: { cases?: { when: string; time: string }[] } } | null;
  steps: { title: string; stage: string; owner: string; condition?: string | null; time?: unknown; timeText?: string | null }[];
};

/** Conditional launch steps change the launch time, so the guide must say which case takes how long. */
export function timeCaseProblems(g: MomentsAndSteps): string[] {
  if (!g.timing) return [];
  const out: string[] = [];
  const launch = g.timing.launch.cases ?? [];
  const steps = g.steps.filter((s) => s.stage === "launch" && s.condition && (s.owner === "provider" || s.time));
  if (steps.length > 0 && launch.length === 0)
    out.push(`timing.launch has no cases, but "${steps[0].title}" applies only in some cases (${steps[0].condition}). Give two to four cases, each with when and its total time; the first is the case timing.launch.short is for.`);
  // A conditional step nobody publishes a time for makes its case open-ended, and the case must say so.
  const open = g.steps.find((s) => s.stage === "launch" && s.condition && s.owner !== "customer_admin" && /no published time/i.test(s.timeText ?? ""));
  if (open && launch.length > 1 && !launch.some((c) => /or more/i.test(c.time)))
    out.push(`timing.launch.cases leave out "${open.title}", which applies only in some cases (${open.condition}) and has no published time. Give the developers it applies to their own case, end its time with "or more", and say in plain words what is added, for example "(adds a security assessment)"; do not copy the step title.`);
  for (const k of ["test", "launch"] as const)
    if ((g.timing[k].cases ?? []).length === 1) out.push(`timing.${k} has only one case. Give every case with its total time, or none when the time is the same for everyone.`);
  return out;
}

type CostLike = { test: string; launch: string; items: { label: string; moment: string; condition?: string | null }[]; cases?: { moment: string; when: string; price: string }[] } | null;

/** A cost only some developers pay changes the price, so the guide must say who pays what. */
export function costCaseProblems(cost: CostLike | undefined): string[] {
  if (!cost) return [];
  const out: string[] = [];
  for (const m of ["test", "launch"] as const) {
    const cases = (cost.cases ?? []).filter((c) => c.moment === m);
    const item = cost.items.find((i) => i.moment === m && i.condition);
    if (item && cases.length === 0)
      out.push(`cost.cases has no ${m} cases, but "${item.label}" is paid only in some cases (${item.condition}). Give two to four ${m} cases, each with when and what that developer pays, including those who do not pay it.`);
    if (cases.length === 1) out.push(`cost.cases has only one ${m} case. Give every case with its price, or none when everyone pays the same.`);
    if (cases.length > 1 && cases[0].price.trim().toLowerCase() !== cost[m].trim().toLowerCase())
      out.push(`cost.${m} says "${cost[m]}", but the first ${m} case says "${cases[0].price}". They must be the same text: one price, for the first case.`);
  }
  return out;
}

export function checkTiming(g: Pick<Guide, "timing" | "time" | "steps"> & Partial<Pick<Guide, "difficultyLines" | "facts">>): string[] {
  const t = g.timing;
  if (!t) return ["The guide has no ready-to-test and ready-to-launch times."];
  const flags: string[] = timeCaseProblems(g);

  // A provider wait step on the way to launch means launch has a wait.
  // Conditional steps (only in some cases) do not hold up every developer, so they are left out.
  const always = g.steps.filter((s) => !s.condition);
  const launchWaitStep = always.some((s) => s.owner === "provider" && s.stage === "launch");
  if (launchWaitStep && t.launch.wait === null) flags.push("A step waits on the provider before launch, but ready to launch says there is no wait.");
  const testWaitStep = always.some((s) => s.owner === "provider" && s.stage !== "launch");
  if (testWaitStep && t.test.wait === null) flags.push("A step waits on the provider before testing, but ready to test says there is no wait.");

  // An optional listing is not part of launch, unless users are capped until the app is listed.
  const f = g.facts;
  const listingIsOptional = f?.optionalListingReview.answer === "yes" && f.reviewBeforeOutsideUsers.answer === "no" && f.userCapBeforeReview.answer === "no";
  if (listingIsOptional && !launchWaitStep && t.launch.wait !== null) flags.push("Ready to launch counts the review of an optional listing, but anyone can connect without it.");

  // The launch wait cannot be shorter than the longest public-launch wait the agent itself quoted.
  const quoted = (g.time?.outsideUsers?.waitParts ?? []).filter((p) => p.gates === "public_launch" && p.range && p.range.max !== null);
  const longest = quoted.sort((a, b) => (maxMinutes(b.range) ?? 0) - (maxMinutes(a.range) ?? 0))[0];
  const launchWait = maxMinutes(t.launch.wait);
  if (longest && launchWait !== null && launchWait < (maxMinutes(longest.range) ?? 0)) {
    flags.push(`Ready to launch waits up to ${show(t.launch.wait!)}, but this guide quotes a wait of up to ${show(longest.range!)}: "${longest.claim.text}"`);
  }

  // Launch work includes the work to get ready to test.
  const testWork = maxMinutes(t.test.work);
  const launchWork = maxMinutes(t.launch.work);
  if (testWork !== null && launchWork !== null && launchWork < testWork) {
    flags.push(`Ready to launch needs up to ${show(t.launch.work)} of work, less than the ${show(t.test.work)} to be ready to test.`);
  }
  // Testing cannot be easy when reaching the test moment means waiting for the provider's approval.
  if (t.test.wait !== null) {
    for (const l of g.difficultyLines ?? []) {
      if (/test/i.test(l.goal) && l.level === "easy") flags.push(`"${l.goal}" is rated easy, but ready to test waits on the provider's approval.`);
    }
  }
  return flags;
}

