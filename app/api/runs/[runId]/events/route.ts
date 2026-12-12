import { loadRun, subscribe } from "@/lib/agent/run";
import type { RunEvent } from "@/lib/guide/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-sent events for one run. Replays every past event, then follows live ones.
 * Each SSE message has `event: <kind>` and `data: <RunEvent JSON>`. The stream ends after a
 * "done" or "error" event. For a finished run it replays the saved log and ends.
 */
export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      const send = (e: RunEvent) => {
        if (closed) return;
        controller.enqueue(enc.encode(`id: ${e.seq}\nevent: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`));
        if (e.kind === "done" || e.kind === "error") close();
      };

      const sub = subscribe(runId, send);
      if (sub) {
        const ping = setInterval(() => {
          if (!closed) controller.enqueue(enc.encode(`: ping\n\n`));
        }, 15_000);
        cleanup = () => {
          clearInterval(ping);
          sub.unsubscribe();
        };
        req.signal.addEventListener("abort", close);
        return;
      }

      const run = await loadRun(runId);
      if (!run) {
        send({ seq: 1, at: new Date().toISOString(), elapsedMs: 0, kind: "error", message: "No run with this id." });
        return;
      }
      for (const e of run.events) send(e);
      if (!closed) {
        // Saved log without a final event: the server stopped during the run.
        send({
          seq: run.events.length + 1,
          at: new Date().toISOString(),
          elapsedMs: 0,
          kind: "error",
          message: "This run was interrupted before it finished.",
        });
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
