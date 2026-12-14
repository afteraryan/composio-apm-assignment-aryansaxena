import { TIME_NOTE, signUpLabel } from "@/lib/guide/signup-view";
import { PLAYERS, methodTitle, playerOf, type Line, type LoggedCall, type Reached, type Walkthrough } from "@/lib/guide/walkthrough";
import { AgentVerifiedIcon } from "./EvidenceIcons";
import { OwnerIcon } from "./SideIcons";
import type { MethodBlock } from "@/lib/guide/evidence-methods";
import MethodMedia from "./MethodMedia";
import MethodStatusTag from "./MethodStatusTag";
import type { PlayerFrame } from "./WalkPlayer";

/** How far a try got, short enough for a tag on a phone. */
export const REACHED_SHORT: Record<Reached, string> = {
  opened: "opened",
  sign_in: "stopped: sign-in page",
  bot_check: "stopped: bot check",
  not_offered: "not offered",
  refused: "refused",
  no_answer: "no clear answer",
  broken: "wrong page",
  needs_account: "not tried",
  provider_side: "not tried",
};

/** Client IDs are never shown, even in what a call returned. */
export const hideClientIds = (text: string) =>
  text.replace(/(\bclient_?id\b"?\s*[:=]\s*)("[^"]*"|[^\s,&}"]+)/gi, (_, key: string, value: string) => `${key}${value.startsWith('"') ? '"(hidden)"' : "(hidden)"}`);

/**
 * What a call returned, as shown on the page. The create-by-code result is saved as a full record; only the request and
 * its answer are shown, as a short request and response.
 */
export function callText(c: LoggedCall): string {
  // Code's old note on when a method's time started is not part of what the provider answered (removed 13 December 2026).
  const raw = c.output.trim().replace(TIME_NOTE, "").trim();
  if (c.tool === "create_by_code_result") {
    try {
      const r = JSON.parse(raw) as { endpoint?: string | null; status?: number | null; result?: string; redirectUri?: string | null; reason?: string | null };
      if (r.endpoint) {
        const lines = [`POST ${r.endpoint}`];
        if (r.redirectUri) lines.push(`redirect_uris: ["${r.redirectUri}"]`);
        lines.push("", `HTTP ${r.status ?? "(no answer)"}`);
        if (r.result === "allowed") lines.push('client_id: "(hidden)"');
        else lines.push(`result: ${r.result ?? "unknown"}${r.reason ? ` (${r.reason})` : ""}`);
        return lines.join("\n");
      }
      // No address to create apps was found: say so in a few lines instead of the full record.
      const r2 = JSON.parse(raw) as { result?: string; reason?: string | null; addresses?: string[] };
      const n = r2.addresses?.length ?? 0;
      return [`result: ${r2.result ?? "unknown"}${r2.reason ? ` (${r2.reason})` : ""}`, `addresses checked: ${n}`, "address to create an app: none found"].join("\n");
    } catch {
      // Not JSON: show it as saved.
    }
  }
  return hideClientIds(raw);
}

const urlOf = (c: LoggedCall | undefined) => (typeof c?.input.url === "string" ? c.input.url : null);

/** The frames of the sign-up try on the guide page: its screenshots in order, each with a short label and the proof number. */
export function signUpFrames(slug: string, w: Walkthrough, n: number): PlayerFrame[] {
  // An action has two pictures: just before it (with a pointer where the agent acts), then the page after.
  // Only the primary method's actions: since the one agent, signUp.calls also holds the steps check and every other method.
  return (w.signUp?.calls ?? [])
    .filter((c) => c.screenshot && playerOf(c) === PLAYERS.primary)
    .flatMap((c) => {
      const label = signUpLabel(c);
      const proof = { href: `/guides/${slug}/evidence#proof-${n}`, n };
      const before = { key: c.id, src: `/api/walkthrough/${slug}/${c.screenshot}`, output: null, label, proof };
      return c.after ? [before, { ...before, key: `${c.id}-after`, src: `/api/walkthrough/${slug}/${c.after}`, label: `After: ${label.charAt(0).toLowerCase()}${label.slice(1)}` }] : [before];
    });
}

/** The tag of a line our walkthrough agent saw and found to match the guide. The same look says "agent-friendly". */
export const AgentVerifiedTag = ({ text = "agent verified" }: { text?: string }) => (
  <span className="tag tag-agent_verified">
    <AgentVerifiedIcon small />
    {text}
  </span>
);

/** The tag of a guide step where our walkthrough agent got to and could not go on: yellow, the same shape. */
export const AgentStoppedTag = () => (
  <span className="tag tag-agent_stopped">
    <span className="ev-pair ev-pair-small">
      <OwnerIcon owner="agent" />
    </span>
    Agent stopped
  </span>
);

/** The first sentence of a text. */
export const firstSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+(?=[A-Z])/)[0];

/**
 * A short summary of what a page fetch returned, for the guide page: the address, where it ended, the HTTP status, the
 * page title or content type. At most five short lines, never the raw answer. Other calls are shown as callText does.
 */
export function callSummary(c: LoggedCall): string {
  if (c.tool !== "open_address" && c.tool !== "read_page") return callText(c);
  const raw = c.output.trim();
  const field = (k: string) => raw.match(new RegExp(`^${k}:[ \\t]*(.+)$`, "m"))?.[1].trim() || null;
  const cut = (t: string) => (t.length > 90 ? `${t.slice(0, 89)}...` : t);
  const asked = field("Asked for") ?? urlOf(c);
  const ended = field("Ended at");
  const status = field("HTTP status");
  const type = field("Content type")?.split(";")[0].trim() ?? null;
  // A markdown answer has no Title line: its first heading is the title, without the path some docs add after it.
  const title = field("Title") ?? raw.match(/^#\s+(.+)$/m)?.[1].replace(/\s*\(\/[^)]*\)\s*$/, "").trim() ?? null;
  // A JSON answer: its first keys say what it is.
  const keys = !title && type?.includes("json") ? [...raw.matchAll(/"([A-Za-z_][\w-]*)"\s*:/g)].slice(0, 4).map((m) => m[1]) : [];
  const lines = [
    asked && `Address: ${shortUrl(asked)}`,
    ended && asked && bareUrl(ended) !== bareUrl(asked) && `Ended at: ${shortUrl(ended)}`,
    status && `HTTP ${status}`,
    type && `Content type: ${type}`,
    title ? `Title: ${title}` : keys.length ? `Keys: ${keys.join(", ")}` : null,
  ].filter((l): l is string => !!l);
  return hideClientIds(lines.slice(0, 5).map(cut).join("\n")) || "Nothing came back.";
}

const bareUrl = (u: string) => u.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();

/**
 * The frames of one line on the guide page: one per call in its proof that has a screenshot or returned text, each
 * labelled with its address and its proof number. Page fetches show a short summary, not the raw answer.
 */
export function walkFrames(slug: string, w: Walkthrough, l: Line, n: number): PlayerFrame[] {
  // Since the one agent, every call is in signUp.calls and walkthrough.calls is empty; older runs kept them apart.
  const byId = new Map([...(w.signUp?.calls ?? []), ...w.calls].map((c) => [c.id, c]));
  const calls = l.proof.map((id) => byId.get(id)).filter((c): c is LoggedCall => !!c && (!!c.screenshot || !!c.output.trim()));
  return calls.map((c) => {
    const url = urlOf(c);
    return {
      key: c.id,
      src: c.screenshot ? `/api/walkthrough/${slug}/${c.screenshot}` : null,
      output: c.screenshot ? null : callSummary(c),
      label: c.tool === "create_by_code_result" || c.tool === "register_app" ? "What the provider answered" : url ? shortUrl(url) : "What came back",
      proof: { href: `/guides/${slug}/evidence#proof-${n}`, n },
    };
  });
}

const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** What our walkthrough agent saw: one block per method, with its status, its video, and its key moments. */
export default function ProofWalkthrough({ slug, blocks }: { slug: string; blocks: MethodBlock[] }) {
  return (
    <ol className="mb-list">
      {blocks.map((b) => (
        <li key={b.n} id={`proof-${b.n}`} className="mb-block">
          <div className="mb-head">
            <div className="mb-title">
              <span className="mb-index">Method {b.index}</span>
              <h3>
                {methodTitle(b.name)} <span className="proof-n mb-proof">{b.n}</span>
              </h3>
            </div>
            {b.status && <MethodStatusTag status={b.status} />}
          </div>
          {b.code.map((text, i) => (
            <pre key={i} className="walk-output mb-code ph-mask">
              {text}
            </pre>
          ))}
          <MethodMedia slug={slug} name={b.name} video={b.video?.file ?? null} moments={b.moments} anchor={`proof-${b.n}`} />
        </li>
      ))}
    </ol>
  );
}
