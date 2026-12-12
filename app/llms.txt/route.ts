import { listGuides } from "@/lib/guide/store";
import { siteOrigin } from "@/lib/site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /llms.txt: what this site is and every guide's agent view, for AI agents (the llms.txt convention). */
export async function GET(req: Request) {
  const origin = siteOrigin(req);
  const guides = await listGuides();
  const text = [
    "# OAuth setup guides",
    "",
    "> Guides for setting up an OAuth app with a provider, so a product can connect to its users' accounts. Each guide was researched with sources and then tried by our agents. Each link below is the guide as plain Markdown for coding agents; the same address without .md is the page for people.",
    "",
    "## Guides",
    "",
    ...guides.map((g) => `- [${g.name}](${origin}/guides/${g.slug}.md): ${g.rating}`),
    "",
  ].join("\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
