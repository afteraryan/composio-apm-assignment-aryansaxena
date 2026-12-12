"use client";
/**
 * The early text of the guide's sections on the run page, from the writer's draft events (LiveGuide.text), before the
 * guide is checked and saved. It uses the guide page's own markup and classes (components/guide/GuideBody.tsx), so a
 * section looks the same before and after the check. The values are not checked against the schema: any part with an
 * unexpected shape renders nothing. Proof numbers are left out until the guide is checked.
 */
import type { MouseEvent, ReactNode } from "react";
import RichText from "@/components/RichText";
import Markdown from "@/components/Markdown";
import MethodBoxes from "@/components/guide/MethodBoxes";
import { stripMarks } from "@/lib/guide/references";
import { cleanExtras } from "@/lib/guide/extras";
import type { DraftText, SectionId } from "@/lib/run-view/live-guide";

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? stripMarks(v).trim() : null);
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const objs = (v: unknown, need: string): Obj[] => (Array.isArray(v) ? v.map(obj).filter((o): o is Obj => !!o && !!str(o[need])) : []);

/**
 * The section's early text, or null when there is none to show yet (or its shape is not as expected). The result
 * starts with the section's h2, as in GuideBody, so the live marks sit beside it.
 */
export function draftContent(id: SectionId, text: DraftText, provider: string): ReactNode | null {
  if (id === "overview") return overview(text.overview);
  if (id === "prerequisites") return prerequisites(text.beforeYouStart);
  if (id === "steps") return steps(text.steps, provider);
  if (id === "otherWays") return text.alternateMethods !== undefined ? alternateMethods(text.alternateMethods) : otherWays(text.otherWays);
  if (id === "blockers") return blockers(text.blockers);
  if (id === "unknowns") return unknowns(text.couldNotVerify);
  return null;
}

/** Text with links and bold, without proof numbers. */
const Rich = ({ text }: { text: string }) => <RichText text={text} />;

function overview(value: unknown) {
  const o = obj(value);
  const all: [string, string | null][] = [
    ["How it works", str(o?.howItWorks)],
    ["What surprises people", str(o?.surprises)],
    ["Decide first", str(o?.decideFirst)],
  ];
  const lines = all.filter((l): l is [string, string] => !!l[1]);
  if (lines.length === 0) return null;
  return (
    <>
      <h2 id="overview">Overview</h2>
      <dl className="overview-lines">
        {lines.map(([label, t]) => (
          <Pair key={label} label={label} text={t} />
        ))}
      </dl>
    </>
  );
}

function Pair({ label, text }: { label: string; text: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <Rich text={text} />
      </dd>
    </>
  );
}

function prerequisites(value: unknown) {
  // The writer's answer has { items, claims }; the stored guide a plain list.
  const list = Array.isArray(value) ? value : obj(value)?.items;
  const items = (Array.isArray(list) ? list : []).map(str).filter((s): s is string => !!s);
  if (items.length === 0) return null;
  return (
    <>
      <h2 id="prerequisites">Prerequisites</h2>
      <p className="lead-in">Have these ready before step 1:</p>
      <ul className="checklist">
        {items.map((b, i) => (
          <li key={i}>
            <span>
              <Rich text={b} />
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The writer's alternate methods as the guide page's boxes: no results and no proof numbers until the check. */
function alternateMethods(value: unknown) {
  const items = objs(value, "name").map((m) => ({
    id: null,
    name: str(m.name)!,
    description: str(m.description) ?? "",
    where: str(m.where),
    // The writer's extra fields, kept only when each part is text, as the saved guide keeps them.
    extras: cleanExtras(objs(m.extras, "label").flatMap((e) => (typeof e.type === "string" && typeof e.value === "string" ? [{ label: str(e.label)!, type: e.type, value: e.value }] : []))),
    result: null,
    sources: [],
  }));
  if (items.length === 0) return null;
  return (
    <>
      <h2 id="alternate-methods">Alternate methods</h2>
      <MethodBoxes items={items} />
    </>
  );
}

/** Runs before 12 December 2026: the writer's text as one Markdown section. */
function otherWays(value: unknown) {
  // The writer's answer had { text, claims }; the stored guide plain text.
  const t = str(value) ?? str(obj(value)?.text);
  if (!t) return null;
  return (
    <>
      <h2 id="alternate-methods">Alternate methods</h2>
      <div id="other-ways">
        <Markdown text={t} />
      </div>
    </>
  );
}

function Line({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return (
    <p>
      <span className="label">{label}</span> <Rich text={text} />
    </p>
  );
}

function blockers(value: unknown) {
  const items = objs(value, "whatYouSee");
  if (items.length === 0) return null;
  return (
    <>
      <h2 id="blockers">What can block you</h2>
      {items.map((b, i) => (
        <details key={i} className="blocker blocker-acc">
          <summary>
            <span className="step-chev" aria-hidden="true" />
            <h3>
              <Rich text={str(b.whatYouSee)!} />
            </h3>
          </summary>
          <div className="blocker-body">
            <Line label="Why it happens:" text={str(b.why)} />
            <Line label="Fix:" text={str(b.fix)} />
            <Line label="Workaround:" text={str(b.workaround)} />
          </div>
        </details>
      ))}
    </>
  );
}

function unknowns(value: unknown) {
  const items = objs(value, "question");
  if (items.length === 0) return null;
  return (
    <>
      <h2 id="unknowns">What we could not find out</h2>
      <ul>
        {items.map((q, i) => {
          const who = str(q.whoToAsk)?.replace(/\.+$/, "");
          const where = str(q.whereToLook)?.replace(/\.+$/, "");
          return (
            <li key={i}>
              <strong>{str(q.question)}</strong>
              {(who || where) && <br />}
              {who && <>Ask: {who}. </>}
              {where && (
                <>
                  Look: <Rich text={where} />.
                </>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Part headings by stage, as the guide page's fallback (the written headings come with the check). */
const STAGE_TITLE: Record<string, (p: string) => string> = {
  build: (p) => `Get it working with your own ${p} account`,
  beta: () => "Let a limited number of people connect",
  launch: () => "Open it to everyone",
};

/** The rows do not open while the guide is written: their text arrives with the check. */
const still = (e: MouseEvent) => e.preventDefault();

/** The steps written so far, as closed rows in the guide's look: grouped into parts by stage, titles only. */
function steps(value: unknown[], provider: string) {
  const list = objs(value, "title");
  if (list.length === 0) return null;
  const p = provider.replace(/\s*\(.*\)\s*$/, "").trim() || provider;
  // Consecutive steps of one stage form a part, as on the guide page.
  const parts: { stage: string; first: number; steps: Obj[] }[] = [];
  list.forEach((s, i) => {
    const stage = typeof s.stage === "string" && STAGE_TITLE[s.stage] ? s.stage : "build";
    if (parts.length === 0 || parts[parts.length - 1].stage !== stage) parts.push({ stage, first: i, steps: [] });
    parts[parts.length - 1].steps.push(s);
  });
  return (
    <>
      <h2 id="steps">Steps</h2>
      <div className="steps-acc">
        {parts.map((part, k) => (
          <section key={k} className="steps-part-group">
            <h3 className="steps-part-head">
              <span>
                Part {k + 1}: {STAGE_TITLE[part.stage](p)}
              </span>
            </h3>
            {part.steps.map((s, j) => (
              <details key={j} className="step-acc lv-draft-step">
                <summary onClick={still} tabIndex={-1}>
                  <span className="step-chev" aria-hidden="true" />
                  <span className="step-title">
                    {part.first + j + 1}. {str(s.title)}
                  </span>
                  <span className="step-meta" />
                  <span className="step-time">{str(s.timeText)}</span>
                </summary>
              </details>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
