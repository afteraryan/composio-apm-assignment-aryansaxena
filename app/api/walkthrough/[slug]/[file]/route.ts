import { promises as fs } from "node:fs";
import path from "node:path";
import { isHiddenGuide } from "@/lib/guide/adult";
import { isSafeId } from "@/lib/guide/store";
import { WALKTHROUGHS_DIR } from "@/lib/guide/walkthrough-store";

// t<n>: the walkthrough's calls; s<n>: the sign-up calls; -after: the page once a sign-up action settled.
const SCREENSHOT = /^[st]\d+(-after)?\.jpg$/;
// One video for each method, named by videoFile in lib/guide/walkthrough.ts.
// A method's video: its name in letters and digits, up to 80 (methodName in lib/guide/walkthrough.ts).
const VIDEO = /^video-[a-z0-9]{1,80}\.mp4$/;

/** Serves a screenshot or a method's video our walkthrough agent saved for a guide. Read only. Videos answer range requests, so players can seek. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; file: string }> }) {
  const { slug, file } = await params;
  const kind = !isSafeId(slug) || isHiddenGuide(slug) ? null : SCREENSHOT.test(file) ? "image/jpeg" : VIDEO.test(file) ? "video/mp4" : null;
  const data = kind ? await fs.readFile(path.join(WALKTHROUGHS_DIR, slug, file)).catch(() => null) : null;
  if (!kind || !data) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = { "content-type": kind, "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" };
  if (kind === "video/mp4") {
    headers["accept-ranges"] = "bytes";
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (m && (m[1] || m[2])) {
      const size = data.length;
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      return new Response(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
    }
  }
  return new Response(new Uint8Array(data), { headers });
}
