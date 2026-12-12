import { agentView } from "@/lib/guide/agent-view";
import { readGuide } from "@/lib/guide/store";
import { siteOrigin } from "@/lib/site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The agent view of a guide, as Markdown. Visitors reach it at /guides/<slug>.md (a rewrite in next.config.mjs). */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = await readGuide(slug);
  if (!guide) return new Response("No guide for this app yet.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(agentView(guide, `${siteOrigin(req)}/guides/${guide.slug}`), { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}
