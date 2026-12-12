/**
 * Measure the "contradicted" verdict on saved guides, without saving anything.
 *   npx tsx scripts/try-contradicted.ts <out.json> gmail slack mercury
 * Page texts come from each guide's run transcript (data/runs/<runId>.transcript.jsonl), as the run read them. Runs the
 * second check again on every claim with a quote, and the proof search on every unverified claim without one, and
 * writes each claim called contradicted, with its quote, the passage and the text said to state the opposite.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { checkClaims } from "../lib/agent/checker";
import { proveClaims } from "../lib/agent/correct";
import { findQuote } from "../lib/guide/quote-check";
import { readGuide } from "../lib/guide/store";
import type { Claim } from "../lib/guide/schema";

/** Every page a run read, by URL, from the read_page results in its transcript (the longest copy of each). */
function pagesOf(runId: string): Map<string, string> {
  const pages = new Map<string, string>();
  const texts = (v: unknown, out: string[]) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => texts(x, out));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => texts(x, out));
  };
  for (const line of readFileSync(`data/runs/${runId}.transcript.jsonl`, "utf8").split("\n")) {
    if (!line.includes("tool_result")) continue;
    const all: string[] = [];
    texts(JSON.parse(line), all);
    for (const t of all) {
      const m = t.match(/^URL: (\S+)/);
      if (m && t.length > (pages.get(m[1])?.length ?? 0)) pages.set(m[1], t);
    }
  }
  return pages;
}

const claimsIn = (v: unknown, out: Claim[] = []): Claim[] => {
  if (Array.isArray(v)) v.forEach((x) => claimsIn(x, out));
  else if (v && typeof v === "object") {
    const o = v as Claim;
    if ("evidence" in o && "text" in o) out.push(o);
    Object.values(v).forEach((x) => claimsIn(x, out));
  }
  return out;
};

/** The writer's own claims, as it first wrote them (its last answer in the transcript), with finding numbers filled in. */
function writerClaims(runId: string): Claim[] {
  let answer: unknown = null;
  const find = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(find);
    if (!v || typeof v !== "object") return;
    const o = v as { name?: string; input?: { steps?: unknown } };
    if (o.name === "StructuredOutput" && o.input?.steps) answer = o.input;
    Object.values(v).forEach(find);
  };
  for (const line of readFileSync(`data/runs/${runId}.transcript.jsonl`, "utf8").split("\n")) if (line.includes("StructuredOutput")) find(JSON.parse(line));
  const findings = JSON.parse(readFileSync(`data/runs/${runId}.findings.json`, "utf8"));
  const list: { quote: string; sourceUrl: string }[] = Array.isArray(findings) ? findings : findings.findings;
  const out: Claim[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as { text?: string; sourceUrl?: string | null; quote?: string | null };
    if (typeof o.text === "string" && "sourceUrl" in o && "quote" in o) {
      const f = /^F(\d+)$/.exec(o.quote?.trim() ?? "");
      const quote = f ? (list[Number(f[1]) - 1]?.quote ?? null) : (o.quote ?? null);
      const sourceUrl = f ? (list[Number(f[1]) - 1]?.sourceUrl ?? null) : (o.sourceUrl ?? null);
      out.push({ id: `w${out.length + 1}`, text: o.text, sourceUrl, quote, endpointUrl: null, check: null, evidence: { label: "quote_confirmed", reason: "quote_found", checkedAt: "", excerpt: null, endpoint: null, note: null } });
      return;
    }
    Object.values(v).forEach(walk);
  };
  walk(answer);
  return out;
}

async function main() {
  const [outFile, ...slugs] = process.argv.slice(2);
  const report: unknown[] = [];
  let cost = 0;
  for (const slug of slugs) {
    const g = (await readGuide(slug))!;
    const pages = pagesOf(g.runId);
    const pageFor = (url: string | null) => (url ? (pages.get(url) ?? [...pages].find(([u]) => u.replace(/[#?].*$/, "") === url.replace(/[#?].*$/, ""))?.[1]) : undefined);
    const raw = process.env.RAW === "1";
    const all = raw ? writerClaims(g.runId) : claimsIn(g);
    const quoted = all.filter((c) => c.sourceUrl && c.quote && c.evidence.label === "quote_confirmed" && (!raw || (pageFor(c.sourceUrl) !== undefined && findQuote(pageFor(c.sourceUrl)!, c.quote).found)));
    const seen = new Set<string>();
    const unique = quoted.filter((c) => !seen.has(`${c.text}|${c.quote}`) && seen.add(`${c.text}|${c.quote}`)).map((c) => ({ ...c, check: null, extraQuote: undefined, removed: undefined }) as Claim);
    const passage = (c: Claim) => {
      const page = pageFor(c.sourceUrl);
      return page && c.quote ? findQuote(page, c.quote, 700).excerpt : c.evidence.excerpt;
    };
    const r = await checkClaims(unique, passage, g.provider.name);
    cost += r.costUsd;
    const unverified = raw ? [] : all.filter((c) => !c.quote && c.evidence.label === "unverified").map((c) => ({ ...c, removed: undefined }) as Claim);
    const p = await proveClaims(unverified, { pages: () => [...pages].map(([url, text]) => ({ url, text })), ignore: [g.provider.name], provider: g.provider.name });
    cost += p.costUsd;
    const counts = { checked: unique.length, contradicted: 0, supported: 0, partly: 0, notSupported: 0, searched: unverified.length, proven: p.proven, searchContradicted: p.contradicted };
    for (const c of unique) {
      const v = c.check?.verdict;
      if (v === "contradicted") counts.contradicted++;
      else if (v === "supported") counts.supported++;
      else if (v === "partly_supported") counts.partly++;
      else if (v === "not_supported") counts.notSupported++;
      if (v === "contradicted" || (raw && v !== "supported")) report.push({ guide: slug, verdict: v, from: "second check", claim: c.text, quote: c.quote, sourceUrl: c.sourceUrl, reason: c.check!.reason, opposite: c.removed?.quote ?? null, removedByCode: !!c.removed, passage: passage(c) });
    }
    for (const c of unverified.filter((x) => x.removed)) report.push({ guide: slug, from: "proof search", claim: c.text, quote: null, sourceUrl: c.removed!.sourceUrl, reason: c.removed!.reason, opposite: c.removed!.quote, removedByCode: true, passage: c.removed!.sourceUrl ? findQuote(pageFor(c.removed!.sourceUrl) ?? "", c.removed!.quote ?? "", 700).excerpt : null });
    console.log(slug, JSON.stringify(counts), `problems: ${[r.problem, p.problem].filter(Boolean).join("; ") || "none"}`);
  }
  writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(`${report.length} contradicted verdicts written to ${outFile}. Cost $${cost.toFixed(3)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
