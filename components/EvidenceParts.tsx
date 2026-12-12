import type { ReactNode } from "react";
import type { Claim, Guide } from "@/lib/guide/schema";
import { AgentVerifiedIcon, AgentWith, EvidenceIcon, type EvidenceIconName } from "./EvidenceIcons";

/**
 * True when the guide went through the current checks: the quote alone must prove its claim, and each numbered sentence
 * is compared with its claims. Guides written before that have no textClaims.
 */
export const hasTextCheck = (g: Pick<Guide, "textClaims">) => (g.textClaims ?? []).length > 0;

/** What was done to check the guides on this page. Says only what is true for all of them. */
export function HowWeCheck({ heading, textCheck, walkthrough = false }: { heading: string; textCheck: boolean; walkthrough?: boolean }) {
  const steps: { icon: ReactNode; title: string; text: string }[] = [
    { icon: <AgentWith name="quote" />, title: "The agent gives a quote", text: "Each claim needs a source page and an exact quote. A claim without a source is marked unverified." },
    { icon: <EvidenceIcon name="search" />, title: "Our code looks for the quote", text: "It must be in the text of the source page, word for word." },
    {
      icon: <AgentWith name="check" />,
      title: "A second AI checks the claim",
      text: `${textCheck ? "The quote must prove the claim." : "The quote and the text around it must support the claim."} If not, the claim gets a better quote, is changed to what the quote says, or is marked unverified.`,
    },
  ];
  if (textCheck) steps.push({ icon: <AgentWith name="sentences" />, title: "The second AI checks the guide", text: "Each numbered sentence is compared with its claims. What they do not prove gets its own unverified number." });
  if (walkthrough)
    steps.push({
      icon: <AgentVerifiedIcon />,
      title: "Our agent walks the guide",
      text: "It may first try to sign up with a throwaway email, typing only values our code gives it. Code stops it at any CAPTCHA, phone, card or document request. It then looks at each step's page with no account and saves a screenshot.",
    });
  return (
    <section className="check-card" data-steps={steps.length} data-walk={walkthrough || undefined}>
      <h2>{heading}</h2>
      <ol>
        {steps.map((s, i) => (
          <li key={s.title}>
            <span className="check-icon">{s.icon}</span>
            <h3>
              {i + 1}. {s.title}
            </h3>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export type Counts = { total: number; quoted: number; endpoint: number; cited: number; unverified: number };

export function countClaims(claims: Claim[]): Counts {
  const n = (l: string) => claims.filter((c) => c.evidence.label === l).length;
  return { total: claims.length, quoted: n("quote_confirmed"), endpoint: n("endpoint_checked"), cited: n("source_cited"), unverified: n("unverified") + n("tested_by_person") };
}

/** A claim that was changed because the second check did not accept it as first written. */
export const wasCorrected = (c: Claim) => !!c.correctionKind || c.originalText !== undefined;

/** correctedHref: where the corrections are listed, when they are on the same page. */
export function CountBoxes({ c, corrected, correctedHref }: { c: Counts; corrected: number; correctedHref?: string }) {
  const boxes: [EvidenceIconName, string, number, string?][] = [
    ["claims", "Claims", c.total],
    ["quote", "Quotes found on the source page", c.quoted],
    ["web", "Web addresses checked by code", c.endpoint],
    ["missing", "Sources named, quote not found", c.cited],
    ["unverified", "Unverified", c.unverified],
    ["corrected", "Corrected after the second check", corrected, correctedHref],
  ];
  return (
    <dl className="count-boxes">
      {boxes
        .filter(([, , n], i) => i === 0 || n > 0)
        .map(([icon, name, n, href]) => (
          <div key={name}>
            <dd>
              {n}
              <EvidenceIcon name={icon} />
            </dd>
            <dt>
              {name}
              {href && (
                <a className="count-link" href={href}>
                  See all corrections
                </a>
              )}
            </dt>
          </div>
        ))}
    </dl>
  );
}
