/**
 * The provider's real logo, taken by code (no model) from the icons its own website declares.
 * Order of preference: the app icon (apple-touch-icon), an SVG icon, the largest declared icon,
 * then /apple-touch-icon.png and /favicon.ico at the site root. The file is saved under
 * data/logos/<slug>.<ext> and served by /api/logos/<slug>, so it works for guides written live.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { decodeEntities, safeGet } from "./web";

const DATA_DIR = process.env.GUIDES_DATA_DIR ?? path.join(process.cwd(), "data");
export const LOGOS_DIR = path.join(DATA_DIR, "logos");
const MAX_BYTES = 600_000;

export type SavedLogo = { file: string; sourceUrl: string };

/** Detect the image type from its first bytes. The server's content type is often wrong for icons. */
export function imageType(b: Buffer): "png" | "jpg" | "gif" | "webp" | "ico" | "svg" | null {
  if (b.length < 8) return null;
  if (b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b.toString("latin1", 0, 3) === "GIF") return "gif";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "ico";
  const head = b.toString("utf8", 0, Math.min(b.length, 600)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

/** Root URLs to look at: each site the guide names, plus its main domain (docs.x.com also tries x.com). */
function origins(urls: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const u of urls) {
    if (!u) continue;
    try {
      const url = new URL(u);
      const parts = url.hostname.split(".");
      const base = parts.length > 2 ? parts.slice(-2).join(".") : url.hostname;
      for (const host of [url.hostname, base, `www.${base}`]) {
        const o = `https://${host}`;
        if (!out.includes(o)) out.push(o);
      }
    } catch {
      /* not a URL */
    }
  }
  return out.slice(0, 6);
}

/** Icons a page declares in <link rel="... icon ...">, best first. */
export function declaredIcons(html: string, base: string): string[] {
  const found: { url: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (n: string) => {
      const m = tag.match(new RegExp(`\\s${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
      return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "").trim() : "";
    };
    const rel = attr("rel").toLowerCase();
    if (!/\bicon\b|apple-touch-icon/.test(rel) || rel.includes("mask-icon")) continue;
    const href = attr("href");
    if (!href || href.startsWith("data:")) continue;
    let url: string;
    try {
      url = new URL(href, base).toString();
    } catch {
      continue;
    }
    const size = Math.max(0, ...(attr("sizes").match(/\d+/g) ?? []).map(Number));
    const isSvg = /\.svg(\?|$)/i.test(url) || attr("type").includes("svg");
    // App icons come first: they are made to sit on any background. An SVG favicon may be drawn for a dark tab bar.
    const score = rel.includes("apple-touch-icon") ? 20_000 + size : isSvg ? 10_000 : size || 16;
    found.push({ url, score });
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.url);
}

/** Find, download and save the provider's logo. Never throws; returns null when no icon could be read. */
export async function fetchLogo(slug: string, urls: (string | null | undefined)[]): Promise<SavedLogo | null> {
  const tried = new Set<string>();
  for (const origin of origins(urls)) {
    const candidates: string[] = [];
    try {
      const page = await safeGet(origin, "text/html");
      if (page.status < 400) candidates.push(...declaredIcons(page.body, page.finalUrl));
      const finalOrigin = new URL(page.finalUrl).origin;
      candidates.push(`${finalOrigin}/apple-touch-icon.png`, `${finalOrigin}/favicon.ico`);
    } catch {
      candidates.push(`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`);
    }
    for (const c of candidates) {
      if (tried.has(c)) continue;
      tried.add(c);
      try {
        const r = await safeGet(c, "image/svg+xml,image/png,image/*;q=0.8,*/*;q=0.5");
        if (r.status !== 200 || r.truncated || r.bytes.length < 100 || r.bytes.length > MAX_BYTES) continue;
        const type = imageType(r.bytes);
        if (!type) continue;
        if (type === "svg" && /<script\b|\bon[a-z]+\s*=/i.test(r.body)) continue; // never keep an SVG that runs code
        await fs.mkdir(LOGOS_DIR, { recursive: true });
        for (const old of await fs.readdir(LOGOS_DIR)) if (old.startsWith(`${slug}.`)) await fs.unlink(path.join(LOGOS_DIR, old));
        const file = `${slug}.${type}`;
        await fs.writeFile(path.join(LOGOS_DIR, file), r.bytes);
        return { file, sourceUrl: r.finalUrl };
      } catch {
        /* try the next candidate */
      }
    }
  }
  return null;
}
