/**
 * The research agent's own tools, served in-process.
 * read_page replaces the SDK's WebFetch, which returns a model summary instead of the page.
 * Our version returns the page text and keeps it, so quotes can be checked by code later.
 */
import { formatLinks, sameSiteLinkLines } from "./links";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { oauthFileOf, type Emit, type RunContext } from "./context";
import { searchForum } from "./forums";
import { BlockedUrlError, errText, safeGet, searchRaw } from "./web";

export const MCP_SERVER_NAME = "research";
export const READ_PAGE_TOOL = `mcp__${MCP_SERVER_NAME}__read_page`;
export const LIST_LINKS_TOOL = `mcp__${MCP_SERVER_NAME}__list_links`;
export const CHECK_ENDPOINT_TOOL = `mcp__${MCP_SERVER_NAME}__check_endpoint`;
export const SEARCH_FORUM_TOOL = `mcp__${MCP_SERVER_NAME}__search_forum`;

const METHOD_WORDS: Record<string, string> = {
  hidden_text: "from text hidden in the HTML",
  markdown: "from the site's Markdown copy",
  forum_data: "through the site's plain-data form",
  browser: "with a headless browser",
};

const PAGE_CHUNK = 20_000;
const FIND_WINDOW = 1_200;
const MAX_FIND_HITS = 6;

export const TIME_UP_NOTICE =
  "TIME IS UP. Stop researching now. Do not call any more tools. Write the final structured answer with what you have; mark anything you could not confirm as unknown and list it under couldNotVerify.";

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

/**
 * cacheOnly: read_page opens only pages already read in this run (for the writer, who works from the searcher's
 * findings and may look again at those pages, but may not fetch new ones).
 * emit: where this server's events go (default ctx.emit); a searcher or the writer passes one that tags its events.
 */
/** links: read_page ends its first chunk with the page's same-site links and their addresses, and list_links is offered (the searchers). */
export function createResearchServer(ctx: RunContext, opts: { cacheOnly?: boolean; emit?: Emit; links?: boolean } = {}) {
  const emit: Emit = opts.emit ?? ctx.emit;
  const warnedUnreadable = new Set<string>();
  const readPage = tool(
    "read_page",
    "Read a public web page and return its text exactly as it appears (HTML stripped). Use this for every page you rely on: quotes you cite must be copied from this output. Long pages come in chunks: pass offset to continue, or pass find to get only the passages around a word or phrase. When the plain page has no text, the reader tries by itself: the site's plain-data form (forums and help centres), text hidden in the HTML, a Markdown copy and a headless browser; the Note line says which one worked. Pass raw_find to search the page's raw HTML, including script data, for a word the text does not show.",
    {
      url: z.string().describe("Full http or https URL."),
      offset: z.number().int().min(0).optional().describe("Character offset to start from, for long pages."),
      find: z
        .string()
        .optional()
        .describe("Optional word or phrase. Returns only passages around each match (case-insensitive)."),
      raw_find: z
        .string()
        .optional()
        .describe(
          "Optional word or phrase to look for in the page's raw HTML, including script data, when the text does not show it. Passages found this way are added to the page's text, so they can be quoted.",
        ),
    },
    async ({ url, offset, find, raw_find }) => {
      if (opts.cacheOnly && !ctx.findPage(url)) {
        return text(`${url} was not read during research. You can open only the pages listed under "Pages read" in the findings. Do not cite this page.`);
      }
      emit(
        "read",
        find ? `Reading: ${url} (looking for "${find}")` : raw_find ? `Reading: ${url} (searching its raw HTML for "${raw_find}")` : `Reading: ${url}`,
        { url },
      );
      const page = await ctx.getPage(url, "agent");
      const prefix = ctx.pastSoftDeadline ? TIME_UP_NOTICE + "\n\n" : "";
      if (raw_find) {
        const hits = page.raw ? searchRaw(page.raw, raw_find) : [];
        if (hits.length === 0) {
          return text(`${prefix}"${raw_find}" was not found in the raw HTML of ${url}${page.raw ? "" : " (this page has no raw HTML: it was read as data or Markdown)"}.`);
        }
        ctx.addRawPassages(url, hits);
        return text(
          `${prefix}URL: ${page.finalUrl ?? url}\nPassages from the raw HTML containing "${raw_find}" (now added to this page's text, so they can be quoted):\n\n${hits.join("\n\n---\n\n")}`,
        );
      }
      // Warn for every page that cannot be used as a source, not only empty ones: a 404 page still has
      // some text ("Page not found"), and it used to pass without a warning. Once per URL per run.
      if (!page.checkable && !warnedUnreadable.has(url)) {
        warnedUnreadable.add(url);
        emit("warning", `No readable text: ${url}. ${page.note ?? ""}`.trim(), { url });
      }
      if (!page.text) {
        return text(
          `${prefix}Could not read ${url}. ${page.note ?? ""} Every automatic way of reading it has been tried, so do not retry it. Find the same fact elsewhere: the provider's help centre or FAQ, search_forum on the forum, Stack Overflow or GitHub issues.`,
        );
      }
      if (page.method && METHOD_WORDS[page.method]) emit("status", `Read ${url} ${METHOD_WORDS[page.method]}`, { url });
      const header = [
        `URL: ${page.finalUrl ?? url}`,
        page.title ? `Title: ${page.title}` : null,
        page.status ? `HTTP status: ${page.status}` : null,
        page.note ? `Note: ${page.note}` : null,
        `Total characters: ${page.text.length}`,
      ]
        .filter(Boolean)
        .join("\n");

      if (find) {
        const hay = page.text.toLowerCase();
        const needle = find.toLowerCase();
        const hits: string[] = [];
        let i = hay.indexOf(needle);
        let lastEnd = -1;
        while (i >= 0 && hits.length < MAX_FIND_HITS) {
          const start = Math.max(0, i - FIND_WINDOW / 2, lastEnd);
          const end = Math.min(page.text.length, i + needle.length + FIND_WINDOW / 2);
          if (end > lastEnd) {
            hits.push(`[chars ${start}-${end}]\n${page.text.slice(start, end)}`);
            lastEnd = end;
          }
          i = hay.indexOf(needle, i + needle.length);
        }
        if (hits.length === 0) return text(`${prefix}${header}\n\n"${find}" was not found on this page. Read it without find, or try another word.`);
        return text(`${prefix}${header}\nMatches for "${find}" (up to ${MAX_FIND_HITS}):\n\n${hits.join("\n\n---\n\n")}`);
      }

      const from = Math.min(offset ?? 0, page.text.length);
      const to = Math.min(page.text.length, from + PAGE_CHUNK);
      const more =
        to < page.text.length
          ? `\n\n[Showing characters ${from}-${to} of ${page.text.length}. Call read_page again with offset ${to} for more, or use find.]`
          : "";
      const links = opts.links && from === 0 ? sameSiteLinkLines(page) : "";
      return text(`${prefix}${header}\n\n${page.text.slice(from, to)}${more}${links ? `\n\n${links}` : ""}`);
    },
  );

  const listLinks = tool(
    "list_links",
    "List the links on a page you have already read with read_page: same-site links first, then links to other sites. Pass filter to keep only links whose text or address contains a word.",
    { url: z.string().describe("A page you already read."), filter: z.string().optional() },
    async ({ url, filter }) => {
      const page = ctx.findPage(url);
      if (!page) return text(`Read ${url} with read_page first.`);
      return text(formatLinks(page, filter));
    },
  );

  const checkEndpoint = tool(
    "check_endpoint",
    "Make one unauthenticated GET request to a public URL and record the HTTP status and the start of the body. Use it to establish facts such as whether the provider publishes OAuth server metadata (for example /.well-known/oauth-authorization-server or /.well-known/openid-configuration) or a dynamic client registration endpoint. Never send credentials.",
    { url: z.string().describe("Full http or https URL.") },
    async ({ url }) => {
      emit("endpoint", `Checking endpoint: ${url}`, { url });
      const checkedAt = new Date().toISOString();
      const prefix = ctx.pastSoftDeadline ? TIME_UP_NOTICE + "\n\n" : "";
      try {
        const r = await safeGet(url, "application/json,*/*;q=0.5");
        const excerpt = r.body.slice(0, 600);
        ctx.endpointChecks.push({ url, status: r.status, contentType: r.contentType || null, bodyExcerpt: excerpt, error: null, checkedAt });
        const file = r.status === 200 ? oauthFileOf(url, r.body) : null;
        if (file) ctx.oauthFiles.set(url, file);
        emit("endpoint", `Endpoint answered ${r.status}: ${url}`, { url, data: { status: r.status } });
        if (r.status >= 200 && r.status < 300) ctx.addEndpointPage(url, r.finalUrl ?? null, r.status, r.body.slice(0, 3000));
        return text(
          `${prefix}URL: ${url}\nFinal URL: ${r.finalUrl}\nHTTP status: ${r.status}\nContent-Type: ${r.contentType}\nBody (first 3000 characters):\n${r.body.slice(0, 3000)}`,
        );
      } catch (e) {
        const error = e instanceof BlockedUrlError ? e.message : errText(e);
        ctx.endpointChecks.push({ url, status: null, contentType: null, bodyExcerpt: "", error, checkedAt });
        return text(`${prefix}Request to ${url} failed: ${error}`);
      }
    },
  );

  const searchForumTool = tool(
    "search_forum",
    "Search inside one forum, help centre or developer Q&A site with that site's own search, which often finds posts a web search misses. Works for Discourse, Vanilla and Zendesk sites (give any URL on the site, for example https://community.example.com or https://support.example.com), and for stackoverflow.com, github.com/<owner>/<repo> and news.ycombinator.com. Returns titles, dates, authors (with staff labels where the site gives them) and URLs. Open a result with read_page before you quote it.",
    {
      site: z.string().describe("A URL or host on the site to search, for example https://community.example.com or github.com/owner/repo."),
      query: z.string().describe("Words to search for. Short queries work best, for example: production approval."),
    },
    async ({ site, query }) => {
      emit("search", `Searching ${site} for: ${query}`, { url: site });
      const prefix = ctx.pastSoftDeadline ? TIME_UP_NOTICE + "\n\n" : "";
      try {
        const r = await searchForum(site, query);
        if (!r) {
          const host = site.replace(/^https?:\/\//, "").split("/")[0];
          return text(`${prefix}${site} has no open search this tool knows (it handles Discourse, Vanilla, Zendesk, Stack Exchange, GitHub and Hacker News). Use WebSearch with site:${host} instead.`);
        }
        if (r.hits.length === 0) return text(`${prefix}${r.platform}: no results for "${query}". Try fewer or different words.`);
        const lines = r.hits.map(
          (h, i) => `${i + 1}. ${h.title} | ${h.date}${h.author ? ` | ${h.author}` : ""}${h.role ? ` (${h.role})` : ""}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`,
        );
        return text(`${prefix}${r.platform} search for "${query}". ${r.note}\n\n${lines.join("\n")}`);
      } catch (e) {
        return text(`${prefix}Search on ${site} failed: ${errText(e)}`);
      }
    },
  );

  return createSdkMcpServer({ name: MCP_SERVER_NAME, version: "1.0.0", tools: opts.links ? [readPage, listLinks, checkEndpoint, searchForumTool] : [readPage, checkEndpoint, searchForumTool], alwaysLoad: true });
}
