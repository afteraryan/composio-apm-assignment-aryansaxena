/**
 * Copies the library guides and logos that are built into the container image onto the server's disk.
 *
 * The image holds the committed guides (the seed). The disk (GUIDES_DATA_DIR, a Railway volume) holds
 * everything that visitors generated. On every start the seed is merged into the disk without ever
 * deleting anything there. This file has no dependency on the app, so the start script stays small.
 *
 * Guide rule, in this order:
 *  1. The disk has no copy, or an invalid one: copy.
 *  2. The seed's generatedAt is strictly newer: copy.
 *  3. Both have the same runId and their content differs: copy. The same run was edited or rechecked in the repo
 *     (a recheck or a hand edit keeps generatedAt and runId), so the repo's copy is the newer version of it.
 *  4. Otherwise keep the disk's copy. That includes a disk copy from another run, such as a guide a visitor
 *     or an admin re-run made on the server.
 * A guide without a runId (on either side) cannot use rule 3. For those, rule 3 is: equal generatedAt and the
 * content differs: copy.
 * Logo rule: copy when the disk has no logo for that slug (any extension), or when the guide for that
 * slug was copied in this run (so a replaced guide brings its logo with it). Otherwise keep the disk's.
 * Screenshots of developer consoles (console-looks) follow the logo rule.
 * Run records (runs/<runId>.json, the run each library guide came from, for its run panel): copied when the disk has
 * no file of that name. A run record never changes once written, so the disk's copy is never replaced.
 * Registrations (registrations.json) record which providers already had their one registration attempt. Entries
 * that the disk lacks are added, so the server never tries a provider that was tried before. The disk's own stay.
 * Known gap: if a replaced guide's logo has a different extension, the old logo file stays (nothing is
 * deleted) and the logo route may keep serving it. Library logos change rarely, so this is accepted.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

/** A walkthrough file the server serves: a screenshot, or a method's video (lib/guide/walkthrough.ts videoFile). */
export const isWalkthroughFile = (f: string) => /^[a-z0-9-]+\.jpg$/.test(f) || /^video-[a-z0-9]{1,80}\.mp4$/.test(f);

/** A run record the seed carries: <slug>-<id>.json (not the run's notes, conversation or other files). */
export const isRunRecordFile = (f: string) => /^[a-z0-9][a-z0-9-]*\.json$/.test(f);

export type Decision = { action: "copy" | "keep" | "skip"; reason: string };

/** A file counts as a guide when it is an object with a text slug and a generatedAt that parses as a date. */
function stamp(g: unknown): number | null {
  if (!g || typeof g !== "object") return null;
  const { slug, generatedAt } = g as { slug?: unknown; generatedAt?: unknown };
  if (typeof slug !== "string" || !slug || typeof generatedAt !== "string") return null;
  const t = Date.parse(generatedAt);
  return Number.isNaN(t) ? null : t;
}

const runIdOf = (g: unknown): string | null => {
  const r = (g as { runId?: unknown } | null)?.runId;
  return typeof r === "string" && r ? r : null;
};

/** JSON text with object keys sorted, so two guides with the same content compare equal whatever their key order. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}

/** Pure decision for one guide. Pass null for a file that is missing or could not be read as JSON. */
export function decideGuide(seed: unknown, dest: unknown): Decision {
  const s = stamp(seed);
  if (s === null) return { action: "skip", reason: "seed file is not a valid guide" };
  const d = stamp(dest);
  if (d === null) return { action: "copy", reason: dest == null ? "not on the disk yet" : "the copy on the disk is invalid" };
  if (s > d) return { action: "copy", reason: "seed is newer" };
  const differs = canonical(seed) !== canonical(dest);
  const seedRun = runIdOf(seed);
  const destRun = runIdOf(dest);
  if (seedRun && destRun) {
    if (seedRun === destRun && differs) return { action: "copy", reason: "same run, edited or rechecked in the repo" };
  } else if (s === d && differs) {
    return { action: "copy", reason: "no run id, same time, different content" };
  }
  return { action: "keep", reason: !differs ? "same version" : s === d ? "same time, other run" : "the disk copy is newer" };
}

/** Pure decision for one logo. */
export function decideLogo(opts: { destHasLogoForSlug: boolean; guideCopied: boolean }): Decision {
  if (!opts.destHasLogoForSlug) return { action: "copy", reason: "no logo on the disk" };
  if (opts.guideCopied) return { action: "copy", reason: "its guide was replaced" };
  return { action: "keep", reason: "logo already on the disk" };
}

export type SeedSummary = { copied: number; kept: number; skipped: number; warnings: string[]; same: boolean };

async function readJsonOrNull(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function copyAtomic(from: string, to: string): Promise<void> {
  await fs.mkdir(path.dirname(to), { recursive: true });
  const tmp = `${to}.${process.pid}.${Date.now()}.tmp`;
  await fs.copyFile(from, tmp);
  await fs.rename(tmp, to);
}

async function list(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

async function samePlace(a: string, b: string): Promise<boolean> {
  try {
    return (await fs.realpath(a)) === (await fs.realpath(b));
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

/** Add the seed's registration results that the disk lacks. A damaged file on the disk is left alone: the app then sends no requests. */
async function seedRegistrations(seedDir: string, dataDir: string, out: SeedSummary): Promise<void> {
  const seed = (await readJsonOrNull(path.join(seedDir, "registrations.json"))) as Record<string, unknown> | null;
  if (!seed) return;
  const to = path.join(dataDir, "registrations.json");
  const text = await fs.readFile(to, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? "{}" : Promise.reject(e)));
  let disk: Record<string, unknown>;
  try {
    disk = JSON.parse(text) as Record<string, unknown>;
  } catch {
    out.warnings.push("registrations.json on the disk is damaged and was left alone");
    return;
  }
  if (Object.keys(seed).every((k) => k in disk)) return;
  const tmp = `${to}.${process.pid}.tmp`;
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(tmp, JSON.stringify({ ...seed, ...disk }, null, 2) + "\n", "utf8");
  await fs.rename(tmp, to);
}

/** Merge the seed's guides, logos, console screenshots and registration results into <dataDir>. Does nothing when both are the same directory. */
export async function seedData(seedDir: string, dataDir: string): Promise<SeedSummary> {
  const out: SeedSummary = { copied: 0, kept: 0, skipped: 0, warnings: [], same: false };
  if (await samePlace(seedDir, dataDir)) return { ...out, same: true };

  const copiedSlugs = new Set<string>();
  for (const f of (await list(path.join(seedDir, "guides"))).filter((f) => f.endsWith(".json")).sort()) {
    const slug = f.slice(0, -5);
    const from = path.join(seedDir, "guides", f);
    const to = path.join(dataDir, "guides", f);
    const d = decideGuide(await readJsonOrNull(from), await readJsonOrNull(to));
    if (d.action === "copy") {
      await copyAtomic(from, to);
      copiedSlugs.add(slug);
      out.copied++;
    } else if (d.action === "keep") out.kept++;
    else {
      out.skipped++;
      out.warnings.push(`skipped guide ${f}: ${d.reason}`);
    }
  }

  for (const dir of ["logos", "console-looks"]) {
    const onDisk = await list(path.join(dataDir, dir));
    for (const f of (await list(path.join(seedDir, dir))).filter((f) => !f.endsWith(".tmp")).sort()) {
      const slug = f.slice(0, f.lastIndexOf("."));
      if (!slug) continue;
      const d = decideLogo({ destHasLogoForSlug: onDisk.some((x) => x.startsWith(`${slug}.`)), guideCopied: copiedSlugs.has(slug) });
      if (d.action === "copy") {
        await copyAtomic(path.join(seedDir, dir, f), path.join(dataDir, dir, f));
        out.copied++;
      } else out.kept++;
    }
  }
  // Walkthrough screenshots and method videos: one folder per guide. Copied when the guide was copied or the disk has
  // none yet. (Videos were left out before 13 December 2026, so library videos answered 404 on the server.)
  const walkDisk = await list(path.join(dataDir, "walkthroughs"));
  for (const slug of (await list(path.join(seedDir, "walkthroughs"))).sort()) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || (walkDisk.includes(slug) && !copiedSlugs.has(slug))) continue;
    for (const f of (await list(path.join(seedDir, "walkthroughs", slug))).filter(isWalkthroughFile)) {
      await copyAtomic(path.join(seedDir, "walkthroughs", slug, f), path.join(dataDir, "walkthroughs", slug, f));
      out.copied++;
    }
  }
  // Run records of library guides: one file per run, never changed once written, so only missing ones are copied.
  const runsDisk = await list(path.join(dataDir, "runs"));
  for (const f of (await list(path.join(seedDir, "runs"))).filter(isRunRecordFile).sort()) {
    if (runsDisk.includes(f)) {
      out.kept++;
      continue;
    }
    await copyAtomic(path.join(seedDir, "runs", f), path.join(dataDir, "runs", f));
    out.copied++;
  }
  await seedRegistrations(seedDir, dataDir, out);
  return out;
}
