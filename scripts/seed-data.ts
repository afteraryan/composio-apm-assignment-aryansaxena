/**
 * Runs before the server starts (from docker-entrypoint.sh): copies the library guides and logos that are
 * built into the image onto the persistent disk. Run with tsx. See lib/guide/seed.ts for the rules.
 * Environment: SEED_DIR (default /app/seed), GUIDES_DATA_DIR (default <cwd>/data).
 */
import path from "node:path";
import { seedData } from "../lib/guide/seed";

const seedDir = process.env.SEED_DIR ?? "/app/seed";
const dataDir = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");

seedData(seedDir, dataDir).then(
  (r) => {
    for (const w of r.warnings) console.warn(`seed: ${w}`);
    if (r.same) console.log("seed: seed directory and data directory are the same, nothing to do");
    else console.log(`seed: ${r.copied} copied, ${r.kept} kept, ${r.skipped} skipped (data directory ${dataDir})`);
  },
  (e) => {
    // A failed seed must not stop the server from starting: the disk keeps whatever it already had.
    console.error("seed: failed, starting anyway:", e);
  },
);
