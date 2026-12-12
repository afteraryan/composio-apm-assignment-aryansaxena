import Link from "next/link";
import { CountBoxes, HowWeCheck, countClaims, hasTextCheck, wasCorrected, type Counts } from "@/components/EvidenceParts";
import Logo from "@/components/Logo";
import { claimsOf, numberGuide } from "@/lib/guide/references";
import { readAllGuides } from "@/lib/ui/claims";
import { logoSlug, logoSrc } from "@/lib/ui/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "How the claims in all guides were checked" };

export default async function EvidencePage() {
  const rows = (await readAllGuides())
    .map((g) => {
      const { references } = numberGuide(g);
      return { g, c: countClaims(claimsOf(references)), corrected: references.filter((r) => wasCorrected(r.claim)).length };
    })
    .sort((a, b) => a.g.provider.name.localeCompare(b.g.provider.name));
  const sum = (f: (c: Counts) => number) => rows.reduce((a, r) => a + f(r.c), 0);
  const total: Counts = { total: sum((c) => c.total), quoted: sum((c) => c.quoted), endpoint: sum((c) => c.endpoint), cited: sum((c) => c.cited), unverified: sum((c) => c.unverified) };

  return (
    <div className="evidence-page">
      <h1>How the claims in all {rows.length} guides were checked</h1>
      <CountBoxes c={total} corrected={rows.reduce((a, r) => a + r.corrected, 0)} />

      <HowWeCheck heading="How we check every guide" textCheck={rows.every((r) => hasTextCheck(r.g))} />

      <h2>Results for each guide</h2>
      <table className="guide-rows">
        <thead>
          <tr>
            <th scope="col">Guide</th>
            <th scope="col">Claims</th>
            <th scope="col">Quotes found</th>
            <th scope="col">Unverified</th>
            <th scope="col">Corrected</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ g, c, corrected }) => (
            <tr key={g.slug}>
              <th scope="row">
                <Link href={`/guides/${g.slug}/evidence`}>
                  <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={24} src={logoSrc(g)} />
                  {g.provider.name}
                </Link>
              </th>
              <td>{c.total}</td>
              <td>{c.quoted}</td>
              <td>{c.unverified}</td>
              <td>{corrected}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
