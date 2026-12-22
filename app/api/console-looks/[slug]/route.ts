import { promises as fs } from "node:fs";
import path from "node:path";
import { CONSOLE_LOOKS_DIR } from "@/lib/agent/console-look";
import { isHiddenGuide } from "@/lib/guide/adult";
import { isSafeId } from "@/lib/guide/store";

/** Serves the screenshot of a provider's developer console, saved by the pipeline at run time. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const image = isSafeId(slug) && !isHiddenGuide(slug) ? await fs.readFile(path.join(CONSOLE_LOOKS_DIR, `${slug}.jpg`)).catch(() => null) : null;
  if (!image) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(image), {
    headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" },
  });
}
