import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import EvidenceTag from "@/components/EvidenceTag";
import { CountBoxes, HowWeCheck, countClaims, hasTextCheck, wasCorrected } from "@/components/EvidenceParts";
import { EvidenceIcon, type EvidenceIconName } from "@/components/EvidenceIcons";
import { OwnerIcon } from "@/components/SideIcons";
import Proof from "@/components/Proof";
import ProofFilter from "@/components/ProofFilter";
import ProofWalkthrough, { AgentVerifiedTag } from "@/components/ProofWalkthrough";
import { DISPLAY_LABELS, DISPLAY_MEANING, countDisplay, displayLabel } from "@/lib/guide/display-label";
import { methodBlocks } from "@/lib/guide/evidence-methods";
import { outcomeOf } from "@/lib/guide/outcome";
import { claimsOf, numberGuide, type Reference } from "@/lib/guide/references";
import type { Claim, Guide } from "@/lib/guide/schema";
import { readGuide } from "@/lib/guide/store";
import { dateText } from "@/lib/ui/format";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const g = await readGuide(slug).catch(() => null);
  return { title: g ? `How the claims in the ${g.provider.name} guide were checked` : "Guide not found" };
}

/** What the correction did, as a heading for the new wording. */
function afterText(c: Claim): { heading: string; text: string } {
  switch (c.correctionKind) {
    case "better_quote":
      return { heading: "Better quote found", text: c.extraQuote?.quote ?? c.quote ?? c.text };
    case "unverified":
      return { heading: "Marked unverified", text: c.text };
    case "unknown":
      return { heading: "Answer set to unknown", text: c.text };
    default:
      return { heading: "Now says", text: c.text };
  }
}

/** A long list that can be collapsed. Open at first. */
function Section({ id, icon, title, count, children }: { id: string; icon: EvidenceIconName | ReactNode; title: string; count: number; children: ReactNode }) {
  return (
    <details className="evidence-acc" id={id} open>
      <summary>
        <span className="step-chev" aria-hidden="true" />
        {typeof icon === "string" ? <EvidenceIcon name={icon as EvidenceIconName} /> : icon}
        <h2>{title}</h2>
        <span className="evidence-acc-count">{count}</span>
      </summary>
      {children}
    </details>
  );
}

function Correction({ r }: { r: Reference }) {
  const c = r.claim;
  const after = afterText(c);
  return (
    <li className="correction">
      <a className="proof-n" href={`#proof-${r.n}`} aria-label={`Claim ${r.n}`}>
        {r.n}
      </a>
      <dl>
        <dt>First written</dt>
        <dd>{c.originalText ?? c.text}</dd>
        <dt>{after.heading}</dt>
        <dd>
          {after.text}
          {r.details.length > 0 && (
            <ul>
              {r.details.map((d) => (
                <li key={d.label}>
                  {d.claim.text} <EvidenceTag label="unverified" />
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Why</dt>
        <dd>{c.correctionReason ?? c.check?.reason}</dd>
      </dl>
    </li>
  );
}

/** A line of the guide's Markdown as plain text: no list dash, figure marks, bold or link addresses. */
const plainLine = (line: string) =>
  line
    .replace(/^\s*[-*]\s+/, "")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

/** A claim taken out of the guide because a page the run read states the opposite. */
function Removed({ r, n }: { r: NonNullable<Guide["removedClaims"]>[number]; n: number }) {
  const said = r.claim.removed;
  return (
    <li className="correction">
      <span className="proof-n">{n}</span>
      <dl>
        <dt>The guide said</dt>
        <dd>{r.claim.text}</dd>
        {r.line && (
          <>
            <dt>In the line</dt>
            <dd>{plainLine(r.line)}</dd>
          </>
        )}
        <dt>Where</dt>
        <dd>{r.where}</dd>
        {said?.quote && (
          <>
            <dt>The page says</dt>
            <dd>
              <blockquote>{said.quote}</blockquote>
              {said.sourceUrl && (
                <a href={said.sourceUrl} rel="noreferrer" target="_blank">
                  {said.sourceUrl.replace(/^https?:\/\//, "")}
                </a>
              )}
            </dd>
          </>
        )}
        <dt>Why it was removed</dt>
        <dd>{said?.reason ?? "A page read states the opposite."}</dd>
      </dl>
    </li>
  );
}

export default async function GuideEvidencePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const raw = await readGuide(slug).catch(() => null);
  if (!raw || outcomeOf(raw) === "provider_not_found") notFound();
  const { references } = numberGuide(raw);
  const claims = claimsOf(references);
  const labels = countDisplay(claims);
  const corrections = references.filter((r) => wasCorrected(r.claim));
  // One block per method the walkthrough tried, numbered after the guide's own, so the guide's numbers never change.
  const blocks = methodBlocks(raw, Math.max(0, ...references.map((r) => r.n)) + 1);
  const groups = [...new Set(references.map((r) => r.group))].map((name) => ({ name, items: references.filter((r) => r.group === name) }));

  return (
    <div className="evidence-page">
      <p className="evidence-links">
        <Link href={`/guides/${raw.slug}`}>Back to the {raw.provider.name} guide</Link>
        <Link className="btn btn-small" href="/evidence">
          See the results for all guides
        </Link>
      </p>
      <h1>How the claims in the {raw.provider.name} guide were checked</h1>
      <p className="muted">Checked on {dateText(raw.generatedAt)}</p>
      <CountBoxes c={countClaims(claims)} corrected={corrections.length} correctedHref="#corrections" />

      <HowWeCheck heading="How this guide was checked" textCheck={hasTextCheck(raw)} walkthrough={!!raw.walkthrough} />

      <h2>What each label means</h2>
      <ul className="key">
        {DISPLAY_LABELS.filter((l) => labels[l] > 0).map((l) => (
          <li key={l}>
            <span>
              <EvidenceTag label={l} />
            </span>
            <span>{DISPLAY_MEANING[l]}</span>
          </li>
        ))}
        {raw.walkthrough && (
          <li>
            <span>
              <AgentVerifiedTag />
            </span>
            <span>Our agent or our code did this step's action and it worked, such as creating the app by code or an account. Looking at a page never counts.</span>
          </li>
        )}
      </ul>

      {raw.walkthrough && (
        <Section
          id="agent"
          icon={
            <span className="ev-pair">
              <OwnerIcon owner="agent" />
            </span>
          }
          title="What our agent saw"
          count={blocks.length}
        >
          <p className="muted walk-when">Run on {dateText(raw.walkthrough.startedAt)}.</p>
          <ProofWalkthrough slug={raw.slug} blocks={blocks} />
        </Section>
      )}

      <Section id="proof" icon="quote" title="All the proof" count={claims.length}>
        <ProofFilter total={claims.length} labels={DISPLAY_LABELS.filter((l) => labels[l] > 0).map((l) => ({ label: l, count: labels[l] }))}>
          {groups.map(({ name, items }) => (
            <section key={name}>
              <h3>{name}</h3>
              <ol className="proof-list">
                {items.map((r) => (
                  <li key={r.n} id={`proof-${r.n}`} data-labels={[r.claim, ...r.details.map((d) => d.claim)].map(displayLabel).join(" ")}>
                    <span className="proof-n">{r.n}</span>
                    <div>
                      {r.where !== r.group && <p className="proof-where">{r.where}</p>}
                      <Proof claim={r.claim} details={r.details.map((d) => ({ label: d.label, text: d.claim.text }))} />
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </ProofFilter>
      </Section>

      <Section id="corrections" icon="corrected" title="All corrections" count={corrections.length}>
        {corrections.length === 0 ? (
          <p>The second check accepted every claim that has a quote.</p>
        ) : (
          <ol className="corrections">
            {corrections.map((r) => (
              <Correction key={r.n} r={r} />
            ))}
          </ol>
        )}
      </Section>

      {(raw.removedClaims ?? []).length > 0 && (
        <Section id="removed" icon="corrected" title="Claims removed because a page states the opposite" count={raw.removedClaims!.length}>
          <p>These were in the guide as first written. A page the run read states the opposite, so they were taken out of the guide, and any line that said them was rewritten without them.</p>
          <ol className="corrections">
            {raw.removedClaims!.map((r, i) => (
              <Removed key={i} r={r} n={i + 1} />
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
}
