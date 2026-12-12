import { FPS, liveOf } from "@/lib/agent/live-cast";
import { isSafeId } from "@/lib/guide/store";

export const dynamic = "force-dynamic";

const BOUNDARY = "frame";
/** At most this many open streams for one run (Aryan, 12 December 2026); the 16th viewer gets 503 and the page says "Too many viewers". */
const MAX_VIEWERS = 15;
const viewers = new Map<string, number>();

/**
 * Our walkthrough agent's browser, live, as MJPEG: the page shows it with <img src>. Private values are already blurred
 * inside the page. 204 when no method of this run is live now. The stream ends when the method ends.
 */
export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const live = isSafeId(runId) ? liveOf(runId) : null;
  if (!live) return new Response(null, { status: 204 });
  if ((viewers.get(runId) ?? 0) >= MAX_VIEWERS) return new Response("Too many viewers", { status: 503 });
  viewers.set(runId, (viewers.get(runId) ?? 0) + 1);
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let sent: Buffer | null = null;
      let closed = false;
      const send = () => {
        const f = live.frame;
        if (closed || !f || f === sent) return;
        sent = f;
        try {
          controller.enqueue(enc.encode(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${f.length}\r\n\r\n`));
          controller.enqueue(new Uint8Array(f));
          controller.enqueue(enc.encode("\r\n"));
        } catch {
          stop();
        }
      };
      // At most FPS frames a second to each viewer, always the newest.
      const timer = setInterval(send, 1000 / FPS);
      const onChange = () => {
        if (live.ended) stop();
      };
      live.listeners.add(onChange);
      stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        live.listeners.delete(onChange);
        viewers.set(runId, Math.max(0, (viewers.get(runId) ?? 1) - 1));
        try {
          controller.close();
        } catch {
          // Already closed by the viewer.
        }
      };
      req.signal.addEventListener("abort", () => stop());
      send();
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    },
  });
}
