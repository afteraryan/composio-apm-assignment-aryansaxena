/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
  async rewrites() {
    // A guide's agent view: the guide page's address with .md on the end (lib/guide/agent-view.ts).
    return { beforeFiles: [{ source: "/guides/:slug.md", destination: "/api/guides/:slug/agent" }] };
  },
};
export default nextConfig;
