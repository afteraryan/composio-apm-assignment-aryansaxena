import { readGuide } from "@/lib/guide/store";
import { agentPrompt } from "@/lib/guide/agent-prompt";
import { guideToMarkdown } from "@/lib/guide/markdown";
import { siteOrigin } from "@/lib/site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET the guide JSON. ?format=prompt: the prompt for a developer's own agent. ?format=markdown: the whole guide as Markdown. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = await readGuide(slug);
  if (!guide) return Response.json({ error: "No guide for this app yet." }, { status: 404 });
  const format = new URL(req.url).searchParams.get("format");
  if (format === "prompt") {
    return new Response(agentPrompt(guide, siteOrigin(req)), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (format === "markdown") {
    return new Response(guideToMarkdown(guide), { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
  }
  return Response.json(guide);
}
