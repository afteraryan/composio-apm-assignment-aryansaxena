import { promises as fs } from "node:fs";
import path from "node:path";
import { LOGOS_DIR } from "@/lib/agent/logo";
import { isHiddenGuide } from "@/lib/guide/adult";
import { isSafeId } from "@/lib/guide/store";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

/** Serves a provider logo saved by the pipeline. Logos are written at run time, so they cannot live in public/. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isSafeId(slug) || isHiddenGuide(slug)) return new Response("Not found", { status: 404 });
  const file = (await fs.readdir(LOGOS_DIR).catch(() => [] as string[])).find((f) => f.startsWith(`${slug}.`));
  const type = file ? TYPES[file.slice(slug.length + 1)] : undefined;
  if (!file || !type) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(await fs.readFile(path.join(LOGOS_DIR, file))), {
    headers: {
      "content-type": type,
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
      // An SVG opened directly in the browser must not run anything.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
