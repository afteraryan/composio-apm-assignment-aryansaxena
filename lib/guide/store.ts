/**
 * Plain JSON file storage. No database.
 *  - data/guides/<slug>.json  one guide per provider (library guides are committed)
 *  - data/runs/<runId>.json   event log of one run, so progress can be replayed later (not committed)
 */
import { primaryName, upgradeAccountMarks, upgradeMethodNames } from "./walkthrough";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isHiddenGuide } from "./adult";
import { outcomeOf } from "./outcome";
import { GuideSchema, type Guide, type GuideSummary, type RunRecord } from "./schema";

const DATA_DIR = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");
const GUIDES_DIR = path.join(DATA_DIR, "guides");
const RUNS_DIR = path.join(DATA_DIR, "runs");

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

export function isSafeId(id: string): boolean {
  return SAFE_ID.test(id);
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await fs.rename(tmp, file);
}

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/**
 * Guide files written before a fact existed lack it. Fill it as "unknown, not researched" so old files still load.
 * Only fills what is missing; never changes an answer.
 */
/**
 * Guides written before the writer gave each step its role (12 December 2026) get roles once, here, and nowhere else:
 * their Composio role as they stored it, and for the account and create-the-app steps the title rule code used before.
 * The rule lives only in this migration; new guides carry the writer's own roles.
 */
export function rolesForOlderSteps(steps: Record<string, unknown>[]): void {
  if (steps.some((s) => "role" in s)) return;
  const title = (s: Record<string, unknown>) => String(s.title ?? "");
  for (const s of steps) s.role = s.composioRole === "auth_config" || s.composioRole === "connect_account" ? s.composioRole : null;
  const free = (s: Record<string, unknown>) => s.role === null && !/composio/i.test(title(s));
  const account = steps.findIndex((s, i) => i < 3 && free(s) && /\b(?:sign ?up|sign ?in|log ?in|account)\b/i.test(title(s)));
  if (account >= 0) steps[account].role = "account";
  const app = steps.findIndex((s) => free(s) && /\b(?:create|register)\b.*\b(?:app|apps|application|integration|connection|client)\b/i.test(title(s)) && !/\b(?:account|workspace|project)\b/i.test(title(s)));
  if (app >= 0) steps[app].role = "create_app";
}

export function upgradeGuide(raw: unknown): unknown {
  const g = raw as { facts?: Record<string, unknown>; generatedAt?: string; time?: Record<string, { waitParts?: unknown[] }>; steps?: Record<string, unknown>[] } | null;
  if (g && typeof g === "object" && Array.isArray(g.steps)) rolesForOlderSteps(g.steps);
  if (g && typeof g === "object" && g.time) {
    for (const t of [g.time.ownAccount, g.time.outsideUsers]) if (t && !t.waitParts) t.waitParts = [];
  }
  // The primary method's older names ("Sign up", "main"), in today's words (lib/guide/walkthrough.ts).
  if (g && typeof g === "object") {
    const x = g as { walkthrough?: unknown; registration?: { method?: unknown } | null };
    upgradeMethodNames(x.walkthrough);
    upgradeAccountMarks(x.walkthrough);
    if (x.registration && typeof x.registration.method === "string") x.registration.method = primaryName(x.registration.method);
  }
  if (!g || typeof g !== "object" || !g.facts || g.facts.optionalListingReview) return raw;
  g.facts.optionalListingReview = {
    answer: "unknown",
    claim: {
      text: "This guide was written before this question was asked, so it is not researched.",
      sourceUrl: null,
      quote: null,
      endpointUrl: null,
      id: "c-listing",
      evidence: { label: "unverified", reason: "no_source", checkedAt: g.generatedAt ?? new Date(0).toISOString(), excerpt: null, endpoint: null, note: null },
      check: null,
    },
  };
  return g;
}

/** Null also for a hidden guide (lib/guide/adult.ts), so no page, list or address shows it. */
export async function readGuide(slug: string): Promise<Guide | null> {
  if (!isSafeId(slug) || isHiddenGuide(slug)) return null;
  const raw = upgradeGuide(await readJson(path.join(GUIDES_DIR, `${slug}.json`)));
  if (!raw) return null;
  const parsed = GuideSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn(`Guide ${slug} does not match the schema:`, parsed.error.issues.slice(0, 3));
    return raw as Guide;
  }
  return parsed.data;
}

/** The research agent's full conversation for one run, one message per line, next to the run log. Not committed. */
export async function saveTranscript(runId: string, messages: unknown[]): Promise<void> {
  if (!isSafeId(runId)) return;
  await fs.mkdir(RUNS_DIR, { recursive: true });
  await fs.writeFile(path.join(RUNS_DIR, `${runId}.transcript.jsonl`), messages.map((m) => JSON.stringify(m)).join("\n") + "\n", "utf8");
}

export async function saveGuide(guide: Guide): Promise<void> {
  if (!isSafeId(guide.slug)) throw new Error(`Unsafe slug: ${guide.slug}`);
  await writeJsonAtomic(path.join(GUIDES_DIR, `${guide.slug}.json`), guide);
}

/** Library listing: only guides with outcome "guide". Pass includeAll to see every saved result. */
export async function listGuides(opts: { includeAll?: boolean } = {}): Promise<GuideSummary[]> {
  let files: string[] = [];
  try {
    files = await fs.readdir(GUIDES_DIR);
  } catch {
    return [];
  }
  const out: GuideSummary[] = [];
  for (const f of files.filter((f) => f.endsWith(".json"))) {
    const g = await readGuide(f.slice(0, -5)).catch(() => null);
    if (!g) continue;
    if (!opts.includeAll && outcomeOf(g) !== "guide") continue;
    out.push({
      slug: g.slug,
      name: g.provider.name,
      status: g.status,
      outcome: outcomeOf(g),
      rating: g.difficulty.rating,
      couldBeUpTo: g.difficulty.couldBeUpTo,
      generatedAt: g.generatedAt,
      totalClaims: g.verification.totalClaims,
      quoteConfirmed: g.verification.byLabel.quote_confirmed ?? 0,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function readRun(runId: string): Promise<RunRecord | null> {
  if (!isSafeId(runId)) return null;
  return (await readJson(path.join(RUNS_DIR, `${runId}.json`))) as RunRecord | null;
}

export async function saveRun(run: RunRecord): Promise<void> {
  await writeJsonAtomic(path.join(RUNS_DIR, `${run.runId}.json`), run);
}
