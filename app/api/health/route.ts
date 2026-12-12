import { promises as fs } from "node:fs";
import path from "node:path";
import { executablePath } from "@/lib/agent/browser";
import pkg from "../../../package.json";

export const dynamic = "force-dynamic";

/**
 * Health check for the host (Railway calls it after a deploy starts) and for people.
 * Cheap on purpose: no model call, no network call. Always answers 200 once the server is up;
 * the facts show what is wrong, for example dataDirWritable false when the disk is not mounted.
 */
export async function GET() {
  const dataDir = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");

  let dataDirWritable = false;
  try {
    await fs.mkdir(dataDir, { recursive: true });
    const probe = path.join(dataDir, `.health-${process.pid}.tmp`);
    await fs.writeFile(probe, "ok");
    await fs.unlink(probe);
    dataDirWritable = true;
  } catch {
    /* reported below */
  }

  let guides = 0;
  try {
    guides = (await fs.readdir(path.join(dataDir, "guides"))).filter((f) => f.endsWith(".json")).length;
  } catch {
    /* no guides folder yet */
  }

  // Written by the Dockerfile: when the image was built and which Chromium it has. Absent locally.
  const build = await fs.readFile("/build-info.txt", "utf8").then((t) => t.trim(), () => null);

  return Response.json(
    {
      ok: true,
      version: pkg.version,
      commit: process.env.RAILWAY_GIT_COMMIT_SHA ?? null,
      dataDirWritable,
      guides,
      browserFound: executablePath() !== null,
      build,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
