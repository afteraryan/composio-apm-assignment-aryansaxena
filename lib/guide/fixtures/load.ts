/**
 * Frozen copies of saved guides for tests that check exact wording. The live files in data/guides change every time a
 * guide is regenerated, so tests that pin wording read these copies instead (taken from main on 2026-12-12).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { GuideSchema, type Guide } from "../schema";
import { upgradeGuide } from "../store";

export async function readFixtureGuide(slug: string): Promise<Guide | null> {
  const raw = upgradeGuide(JSON.parse(await fs.readFile(path.join("lib", "guide", "fixtures", `${slug}.json`), "utf8")));
  if (!raw) return null;
  const parsed = GuideSchema.safeParse(raw);
  return parsed.success ? parsed.data : (raw as Guide);
}
