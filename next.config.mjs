/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
  // PostHog's addresses end in a slash (/ingest/i/v0/e/). Next would answer them with a redirect, so the automatic
  // redirect is off and proxy.ts does the same redirect for every other page.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    // A guide's agent view: the guide page's address with .md on the end (lib/guide/agent-view.ts).
    return { beforeFiles: [{ source: "/guides/:slug.md", destination: "/api/guides/:slug/agent" }] };
  },
};
export default nextConfig;
