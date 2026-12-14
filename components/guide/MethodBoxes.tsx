/**
 * The "Alternate methods" section's list (Aryan, 12 December 2026): one box per method, numbered in the order
 * methodsView gives (worked, blocked, not tried, neutral), with a gap between boxes. Each box opens on its own; the
 * first is open. Shared by the guide page (components/guide/GuideBody.tsx) and the run page's early text
 * (components/run/DraftSections.tsx), which has no results and no proof numbers yet.
 *
 * A box holds, in order: the description, where to do it, what the docs say (the method's extra fields), what our
 * agent found by trying it, the agent's own reason when it adds to the chip, and our code's request and answer.
 */
import type { ReactNode } from "react";
import Markdown from "@/components/Markdown";
import MethodStatusTag from "@/components/MethodStatusTag";
import { RefLine } from "@/components/Refs";
import { safeUrl } from "@/lib/guide/safe-url";
import { shownType, type Extra } from "@/lib/guide/extras";
import type { CreateByCode, MethodResult, MethodView } from "@/lib/guide/alternate-methods";
import type { MethodAccess } from "@/lib/guide/method-access";

export type MethodBoxItem = {
  /** Null on the run page before code gives the method its id. */
  id: string | null;
  name: string;
  /** Markdown; [[n]] marks are proof numbers. */
  description: string;
  where: string | null;
  /** What the docs say: the writer's extra fields. For a method our code found, what the provider's settings say. */
  extras: Extra[];
  /** Who listed the method. Missing on the run page, where every method is the writer's. */
  listedBy?: MethodView["listedBy"];
  /** Null while the guide is written: nothing is tried yet. */
  result: MethodResult | null;
  sources: number[];
  /** Shown after the "Created by our code" label: the proof number of our code's try. */
  codeRef?: ReactNode;
  /** Shown under the request and answer: what a person found when they used the app our code created. */
  codeNote?: ReactNode;
  /** The method's own time and cost (Aryan, 13 December 2026), each with its proof number. Missing on older guides. */
  values?: { label: string; value: string; proof: ReactNode }[];
  /** Whether the method is OAuth and whose data it reaches. Missing in older guides: no chip. */
  access?: MethodAccess | null;
};

/** The address without https:// and www., for reading. */
const whereText = (u: string) => u.trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

/** What our code sent and what came back, as lines of text. The client ID is never shown. */
export function codeText(c: CreateByCode): string {
  const lines = [`${c.request.method} ${c.request.url}`, `redirect_uris: ${JSON.stringify(c.request.redirectUris)}`, "", c.answer.status !== null ? `HTTP ${c.answer.status}` : "No answer"];
  if (c.answer.clientId) lines.push(`client_id: "${c.answer.clientId}"`);
  if (c.answer.message) lines.push(c.answer.message);
  return lines.join("\n");
}

/** The chip on the right of the box: green worked, yellow blocked, grey for the rest. */
const chip = (r: MethodResult) => ({ status: r.status === "worked" || r.status === "blocked" ? r.status : ("neutral" as const), label: r.label });

/** The small tag beside the name of a method the guide's sources do not list. */
const FOUND_BY: Record<MethodView["listedBy"], string | null> = { docs: null, code: "Found by our code" };

/** An address as a link, or as code when it is not a web address. */
function Address({ value }: { value: string }) {
  const href = safeUrl(value);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {whereText(value)}
    </a>
  ) : (
    <code>{value}</code>
  );
}

/** One extra field's value, shown by its type; a type code does not know shows as text. */
function ExtraValue({ e }: { e: Extra }) {
  const t = shownType(e);
  const v = e.value.trim();
  if (t === "link") return <Address value={v} />;
  if (t === "list") {
    const items = v.split(/\n+/).map((s) => s.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean);
    return (
      <ul className="way-list">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    );
  }
  if (t === "yes_no") return <>{/^(?:y|yes|true)$/i.test(v) ? "Yes" : /^(?:n|no|false)$/i.test(v) ? "No" : v}</>;
  return <>{v}</>;
}

/** A labelled list of extra fields: "The docs say" or "Our agent found". */
function Extras({ title, list }: { title: string; list: Extra[] }) {
  if (list.length === 0) return null;
  return (
    <div className="way-extras">
      <p className="way-sub">{title}</p>
      <dl className="way-facts">
        {list.map((e) => (
          <div key={e.label} className="way-fact">
            <dt>{e.label}</dt>
            <dd>
              <ExtraValue e={e} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The agent's reason, when it says more than the chip: not empty, and not just the chip's own words. */
function reasonToShow(r: MethodResult | null): string | null {
  const reason = r?.reason?.trim();
  if (!r || !reason) return null;
  const a = plain(reason);
  const b = plain(r.label);
  return a && a !== b && !b.includes(a) ? reason : null;
}

export default function MethodBoxes({ items }: { items: MethodBoxItem[] }) {
  return (
    <ol className="way-boxes" id="other-ways">
      {items.map((m, i) => {
        const foundBy = m.listedBy ? FOUND_BY[m.listedBy] : null;
        const reason = reasonToShow(m.result);
        return (
          <li key={m.id ?? i}>
            <details className="way-acc" id={m.id ? `method-${m.id}` : undefined} open={i === 0}>
              <summary>
                <span className="step-chev" aria-hidden="true" />
                <span className="way-n">{i + 1}</span>
                <h3 className="way-title">
                  {m.name}
                  {m.access && (
                    <span className="way-access">
                      <span className="way-access-kind">{m.access.kind}</span>
                      <span className="way-access-reach">{m.access.reach}</span>
                    </span>
                  )}
                  {foundBy && <span className="way-found">{foundBy}</span>}
                </h3>
                {/* A worked method carries the agent-friendly icon; every other result keeps the plain square. */}
                {m.result && <MethodStatusTag plain={m.result.status !== "worked"} status={chip(m.result)} />}
              </summary>
              <div className="way-body">
                <Markdown text={m.description} />
                <RefLine numbers={m.sources} />
                {(m.where || (m.values ?? []).length > 0) && (
                  <dl className="way-facts">
                    {m.where && (
                      <div className="way-fact">
                        <dt>Where</dt>
                        <dd>
                          <Address value={m.where} />
                        </dd>
                      </div>
                    )}
                    {(m.values ?? []).map((v) => (
                      <div key={v.label} className="way-fact">
                        <dt>{v.label}</dt>
                        <dd>
                          {v.value}
                          {v.proof}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                <Extras title={m.listedBy === "code" ? "The provider's settings say" : "The docs say"} list={m.extras} />
                <Extras title="Our agent found" list={m.result?.found ?? []} />
                {reason && (
                  <p className="way-reason">
                    <span className="way-reason-label">Our agent&apos;s reason:</span> {reason}
                  </p>
                )}
                {m.result?.createByCode && (
                  <div className="way-code">
                    <p className="way-code-label" id="create-by-code">
                      Created by our code, with no account
                      {m.codeRef}
                    </p>
                    <pre className="ph-mask">{codeText(m.result.createByCode)}</pre>
                    {m.codeNote}
                  </div>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
