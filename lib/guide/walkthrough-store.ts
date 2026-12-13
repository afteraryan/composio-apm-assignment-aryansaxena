/**
 * Puts a walkthrough run onto its guide: the report goes into the guide file as guide.walkthrough, and the
 * screenshots go to data/walkthroughs/<slug>/. Calls no model and opens no page.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { isSafeId, readGuide } from "./store";
import { WalkthroughSchema, checkReport, methodName, stoppedAtStep, withoutCreateByCodeEchoes, type Walkthrough } from "./walkthrough";

const DATA_DIR = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");
export const WALKTHROUGHS_DIR = path.join(DATA_DIR, "walkthroughs");

/** Re-apply the current rules of code to a saved run: drop repeats of the create-by-code result, recompute the stop and the problems. */
export function withCurrentRules(w: Walkthrough, stepCount: number): Walkthrough {
  const callId = w.tries.find((t) => t.kind === "create_by_code")?.proof[0] ?? null;
  const code = w.tries.filter((t) => t.kind === "create_by_code");
  const tries = [...code, ...withoutCreateByCodeEchoes(w.tries.filter((t) => t.kind !== "create_by_code"), callId)];
  // A call keeps its method only when the agent announced that route (new_route); older runs named every page.
  const announced = new Set(w.calls.filter((c) => c.tool === "new_route").map((c) => methodName(c.input.name)).filter(Boolean));
  const calls = w.calls.map(({ method, ...c }) => (method && announced.has(methodName(method)) ? { ...c, method } : c));
  // The one agent's calls are all in signUp.calls; its step lines point there.
  return { ...w, calls, tries, stoppedAtStep: stoppedAtStep(w.steps), problems: checkReport(w.steps, tries, [...calls, ...(w.signUp?.calls ?? [])], stepCount, !w.primaryWithoutSigningIn) };
}

/** Copy a run's screenshots to data/walkthroughs/<slug>/, replacing the guide's earlier ones. */
export async function saveScreenshots(w: Pick<Walkthrough, "slug" | "calls" | "signUp">, runDir: string): Promise<void> {
  if (!isSafeId(w.slug)) throw new Error(`Unsafe slug: ${w.slug}`);
  const to = path.join(WALKTHROUGHS_DIR, w.slug);
  await fs.rm(to, { recursive: true, force: true });
  await fs.mkdir(to, { recursive: true });
  for (const c of [...(w.signUp?.calls ?? []), ...w.calls]) for (const f of [c.screenshot, c.after]) if (f) await fs.copyFile(path.join(runDir, f), path.join(to, f));
}

/** Attach the run in `runDir` to its guide. Returns the guide's slug. Replaces any earlier walkthrough and its screenshots. */
export async function attachWalkthrough(runDir: string): Promise<string> {
  const w = WalkthroughSchema.parse(JSON.parse(await fs.readFile(path.join(runDir, "walkthrough.json"), "utf8")));
  const guide = await readGuide(w.slug);
  if (!guide) throw new Error(`No guide for ${w.slug}`);
  await saveScreenshots(w, runDir);
  // Only the walkthrough field changes: the rest of the file is kept as it is, field order included.
  if (!isSafeId(w.slug)) throw new Error(`Unsafe slug: ${w.slug}`);
  const file = path.join(DATA_DIR, "guides", `${w.slug}.json`);
  const raw = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
  raw.walkthrough = withCurrentRules(w, guide.steps.length);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(raw, null, 2) + "\n", "utf8");
  await fs.rename(tmp, file);
  return w.slug;
}
