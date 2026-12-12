import type { Claim } from "@/lib/guide/schema";
import EvidenceTag from "./EvidenceTag";
import { safeUrl } from "@/lib/guide/safe-url";

/** The parts of a claim the page shows as its proof. */
export type ProofClaim = Pick<Claim, "text" | "sourceUrl" | "quote" | "evidence" | "check" | "correctionKind" | "extraQuote">;

function Quote({ quote, url }: { quote: string; url: string | null }) {
  return (
    <div className="proof-quote">
      <blockquote>{quote}</blockquote>
      {url && <SourceLink url={url} />}
    </div>
  );
}

function SourceLink({ url: raw }: { url: string }) {
  const url = safeUrl(raw);
  if (!url) return null;
  return (
    <a className="proof-source" href={url} target="_blank" rel="noreferrer">
      {url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
    </a>
  );
}

/** One claim with its label, its quote and its source. Used in the pop-up on the guide and on the evidence page. */
export default function Proof({ claim: c, details = [] }: { claim: ProofClaim; details?: { label: string; text: string }[] }) {
  const ep = c.evidence.endpoint;
  // A claim marked unverified may still hold the quote that failed the check. That quote proves nothing, so it is not shown.
  const showQuote = !!c.quote && c.evidence.label !== "unverified";
  return (
    <div className="proof">
      <p className="proof-claim">{c.text}</p>
      <EvidenceTag claim={c} />
      {showQuote && <Quote quote={c.quote!} url={c.extraQuote?.sourceUrl === c.sourceUrl ? null : c.sourceUrl} />}
      {showQuote && c.extraQuote && <Quote quote={c.extraQuote.quote} url={c.extraQuote.sourceUrl} />}
      {!showQuote && !ep && c.sourceUrl && c.evidence.label !== "unverified" && <SourceLink url={c.sourceUrl} />}
      {c.correctionKind === "unverified" && c.sourceUrl && (
        <div className="proof-quote">
          <span className="proof-note">This page was cited, but the quote from it does not prove the claim:</span>
          <SourceLink url={c.sourceUrl} />
        </div>
      )}
      {ep && (
        <div className="proof-quote">
          <SourceLink url={ep.url} />
          <span className="proof-note">
            {ep.status === null ? "No answer" : `Answered HTTP ${ep.status}`} on {ep.checkedAt.slice(0, 10)}
          </span>
        </div>
      )}
      {details.length > 0 && (
        <ul className="proof-details">
          {details.map((d) => (
            <li key={d.label}>
              <span className="proof-n">{d.label}</span>
              <span>
                {d.text} <EvidenceTag label="unverified" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
