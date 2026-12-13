/**
 * The small numbers in the guide text, each pointing to a claim and its proof.
 *
 * The writer puts a mark such as [[1]] after a statement. It counts inside the claim list of its own section: a step, a
 * blocker, an alternate method, the overview, the difficulty reason, the Time and Cost notes (and Other ways in older
 * guides), or the prerequisites. The stored guide keeps one shared list, textClaims, for every section outside steps,
 * blockers and alternate methods: sectionClaimsToTextClaims
 * moves the agent's section lists there. Code then gives every claim one number for the whole guide, in reading order (numberGuide), so the
 * guide page and the guide's evidence page always agree. Claims that no text points to come after the numbered text.
 *
 * Guides written before the marks existed have none: their steps and blockers list the numbers of their claims on a
 * "Sources" line instead.
 */
import { isComposioRole } from "./schema";
import { FACT_KEYS, FACT_QUESTIONS, type AgentGuide, type Claim, type ClaimInput, type Guide, type WrittenGuide } from "./schema";
import { displayOrder } from "./session-code";
import { methodsFromWriter } from "./alternate-methods";

export const REF_MARK = /\[\[(\d+)\]\]/g;
/** Also matches several numbers in one mark, "[[1, 2]]", which agents sometimes write. */
const ANY_MARK = /[ \t]*\[\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]\]/g;

export const stripMarks = (text: string) => text.replace(ANY_MARK, "");
const marksIn = (text: string | null | undefined) => [...(text ?? "").matchAll(ANY_MARK)].flatMap((m) => m[1].split(",").map(Number));

type Step = { title: string; owner?: string; details?: string; clicks?: { text: string; paste: string | null }[]; why?: string | null; commonMistake: string | null; role?: string | null; claims: unknown[] };
type Blocker = { whatYouSee: string; why: string; fix: string; workaround: string | null; claims: unknown[] };
type Method = { name: string; description: string; claims: unknown[] };
/** The parts of a guide whose text may carry marks. Both the agent's answer and the stored guide fit. */
type Citable = {
  overview: { howItWorks: string; surprises: string; decideFirst: string } | null;
  overallDifficulty: { level: string; reason: string } | null;
  timeNotes: string | null;
  costNotes: string | null;
  otherWays: string | null;
  alternateMethods?: Method[];
  beforeYouStart: string[];
  textClaims?: unknown[];
  steps: Step[];
  blockers: Blocker[];
};

/** The group of the alternate methods' text. */
const METHODS = "Alternate methods";

/** Where a text is in the guide: the section heading, and the step or blocker inside it. */
type Place = { group: string; where: string };

/** Map every text that may carry marks, in reading order, with the claim list its marks count in. */
export function mapCitable<G extends Citable>(g: G, fn: (text: string, claims: unknown[], place: Place) => string): G {
  const shared = g.textClaims ?? [];
  const at = (group: string) => (t: string) => fn(t, shared, { group, where: group });
  const opt = <T extends string | null | undefined>(t: T, f: (s: string) => string): T => (t ? (f(t) as T) : t);
  const overview = g.overview && {
    ...g.overview,
    howItWorks: at("Overview")(g.overview.howItWorks),
    surprises: at("Overview")(g.overview.surprises),
    decideFirst: at("Overview")(g.overview.decideFirst),
  };
  const overallDifficulty = g.overallDifficulty && { ...g.overallDifficulty, reason: at("Setup difficulty")(g.overallDifficulty.reason) };
  const timeNotes = opt(g.timeNotes, at("Time"));
  const costNotes = opt(g.costNotes, at("Cost"));
  const otherWays = opt(g.otherWays, at("Other ways to connect"));
  // A method's marks count in its own claims, as a step's do.
  const methods = g.alternateMethods && {
    alternateMethods: g.alternateMethods.map((m) => ({ ...m, description: fn(m.description, m.claims, { group: METHODS, where: `Alternate method: ${stripMarks(m.name)}` }) })),
  };
  const beforeYouStart = (g.beforeYouStart ?? []).map(at("Prerequisites"));
  const steps = g.steps.map((s, i) => {
    const f = (t: string) => fn(t, s.claims, { group: "Steps", where: `Step ${i + 1}: ${s.title}` });
    return { ...s, details: opt(s.details, f), clicks: (s.clicks ?? []).map((c) => ({ ...c, text: f(c.text) })), why: opt(s.why, f), commonMistake: opt(s.commonMistake, f) };
  });
  const blockers = g.blockers.map((b) => {
    const f = (t: string) => fn(t, b.claims, { group: "What can block you", where: stripMarks(b.whatYouSee) });
    return { ...b, whatYouSee: f(b.whatYouSee), why: f(b.why), fix: f(b.fix), workaround: opt(b.workaround, f) };
  });
  return { ...g, overview, overallDifficulty, timeNotes, costNotes, otherWays, ...methods, beforeYouStart, steps, blockers } as G;
}

/** A mark with one or more numbers, without the space before it. */
const MARK = /\[\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]\]/g;

/**
 * Turn the agent's answer into the stored shape. In the answer every text section outside steps and blockers has its
 * own claims; stored, they share one list, textClaims, in reading order. Each section's claims are added to the end of
 * textClaims and its marks move up by the number of claims already there. A mark that points to no claim of its own
 * section becomes [[0]], so it can never point to another section's claim; cleanMarks then removes it. Each alternate
 * method keeps its own claims, as a step does; code gives it its id and says who can try it.
 */
export function sectionClaimsToTextClaims(a: AgentGuide): WrittenGuide {
  const textClaims: ClaimInput[] = [];
  const section = (claims: ClaimInput[]) => {
    const offset = textClaims.length;
    textClaims.push(...claims);
    return (t: string) =>
      t.replace(MARK, (_, list: string) =>
        list
          .split(",")
          .map(Number)
          .map((n) => `[[${n >= 1 && n <= claims.length ? n + offset : 0}]]`)
          .join(""),
      );
  };
  const { overview, overallDifficulty, timeNotes, costNotes, alternateMethods, beforeYouStart, ...rest } = a;
  const ov = overview && section(overview.claims);
  const od = overallDifficulty && section(overallDifficulty.claims);
  // A section with no text keeps its claims too: nothing the agent found is lost.
  const notes = (n: { text: string; claims: ClaimInput[] } | null) => {
    if (!n) return null;
    const text = section(n.claims)(n.text);
    return text.trim() ? text : null;
  };
  const time = notes(timeNotes);
  const cost = notes(costNotes);
  const before = section(beforeYouStart.claims);
  return {
    ...rest,
    overview: overview && ov && { howItWorks: ov(overview.howItWorks), surprises: ov(overview.surprises), decideFirst: ov(overview.decideFirst) },
    overallDifficulty: overallDifficulty && od && { level: overallDifficulty.level, reason: od(overallDifficulty.reason) },
    timeNotes: time,
    costNotes: cost,
    otherWays: null,
    alternateMethods: methodsFromWriter(alternateMethods ?? []),
    beforeYouStart: beforeYouStart.items.map(before),
    textClaims,
  };
}

/** How many numbers the marks in a guide's text carry, for the run log. */
export function countMarks(g: Citable): number {
  let n = 0;
  mapCitable(g, (text) => {
    n += marksIn(text).length;
    return text;
  });
  return n;
}

/**
 * Clean the marks in an agent's answer: one number per mark, marks that point to no claim removed, and no mark left
 * in a text that cannot show one (titles, short values, summaries).
 */
export function cleanMarks<G extends Citable>(g: G): G {
  const kept = mapCitable(g, (text, claims) =>
    text.replace(ANY_MARK, (_, list: string) =>
      list
        .split(",")
        .map(Number)
        .filter((n) => n >= 1 && n <= claims.length)
        .map((n) => `⟦${n}⟧`)
        .join(""),
    ),
  );
  const walk = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") return key === "quote" ? v : stripMarks(v).replace(/⟦(\d+)⟧/g, "[[$1]]");
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return walk(kept) as G;
}

/** The guide with every mark removed, for exports that give each claim in full. */
export const withoutMarks = <G extends Citable>(g: G): G => mapCitable(g, stripMarks);

/** Marks that point to no claim, and steps and blockers without claims or marks, in plain words. For the run log only: they never send the agent back. A step the provider owns is a wait, which needs no mark. */
export function referenceProblems(g: Citable): string[] {
  const out: string[] = [];
  mapCitable(g, (text, claims, place) => {
    const bad = marksIn(text).filter((n) => n < 1 || n > claims.length);
    if (bad.length > 0) out.push(`${place.where}: the mark [[${bad[0]}]] points to no claim; its claim list has ${claims.length}.`);
    return text;
  });
  // Whether a line of the text sections without a mark needs one is judged by the text check (unmarkedParts), not here.
  g.steps.forEach((s, i) => {
    if (!isComposioRole(s.role) && s.claims.length === 0)
      out.push(`Step ${i + 1} ("${s.title}") has no claims. Add the fact or instruction it rests on, with its quote (or null source if no page states it), and mark it in the step's text.`);
    else if (s.owner !== "provider" && s.claims.length > 0 && marksIn([...(s.clicks ?? []).map((c) => c.text), s.why, s.commonMistake].join(" ")).length === 0)
      out.push(`Step ${i + 1} ("${s.title}") has claims but no mark. Add [[1]] in the click, why or commonMistake that its first claim proves.`);
  });
  if (g.blockers.length === 0 && g.steps.length > 0)
    out.push("blockers is empty. Add what can stop the developer or their first customers (an error, a rejection, a limit, an admin setting), each with why, the fix and its claims.");
  g.blockers.forEach((b) => {
    if (b.claims.length === 0) out.push(`Blocker "${stripMarks(b.whatYouSee).slice(0, 60)}" has no claims.`);
    else if (marksIn(b.whatYouSee + b.why).length === 0) out.push(`Blocker "${b.whatYouSee.slice(0, 60)}" has no mark in whatYouSee or why.`);
  });
  (g.alternateMethods ?? []).forEach((m) => {
    if (m.claims.length === 0) out.push(`Alternate method "${m.name.slice(0, 60)}" has no claims.`);
    else if (marksIn(m.description).length === 0) out.push(`Alternate method "${m.name.slice(0, 60)}" has claims but no mark in its description.`);
  });
  return out;
}

/** One or more marks in a row, with the text they stand behind: from the mark before, or the start of the line. */
const MARK_GROUP = /(?:\[\[\d+\]\])+/g;

/**
 * marked: false for text with no mark after it in a text section (Overview, Setup difficulty, Time, Cost, Other ways,
 * Alternate methods, Prerequisites): a whole line without marks, or what follows a line's last mark. The prompt asks for a mark after every fact there, so the text check judges whether the line states
 * one. Steps and blockers are left out: most of their lines are instructions, and their claims are listed under them.
 */
export type CitedPart = { id: string; line: string; part: string; claims: Claim[]; marked: boolean; raw: string; nums: number[]; where: string };

/** The sections where every fact needs a mark (the groups mapCitable gives them). */
const EVERY_FACT_MARKED = new Set(["Overview", "Setup difficulty", "Time", "Cost", "Other ways to connect", METHODS, "Prerequisites"]);

/** Visit every group of marks in the guide text, and every unmarked line of the sections above. The visitor may return marks to add after it. */
function eachPart<G extends Guide>(g: G, visit: (p: CitedPart, list: Claim[]) => string): G {
  let n = 0;
  return mapCitable(g, (text, claims, place) => {
    const list = claims as Claim[];
    // Agents sometimes write the two characters "\\n" for a line break; both end a line.
    return text
      .split(/(\\n|\n)/)
      .map((line) => {
        let from = 0;
        const out = line.replace(MARK_GROUP, (marks, at: number) => {
          const part = line.slice(from, at).replace(/^[\s,.;:*-]+/, "");
          from = at + marks.length;
          const nums = marksIn(marks);
          return marks + visit({ id: `p${++n}`, line: stripMarks(line).trim(), part: part.trim(), claims: nums.flatMap((k) => list[k - 1] ?? []), marked: true, raw: line.trim(), nums, where: place.where }, list);
        });
        // Text with no mark after it: the whole line when it has none, else what follows its last mark.
        const rest = line.slice(from).replace(/^[\s,.;:*-]+/, "").trim();
        if (!EVERY_FACT_MARKED.has(place.group) || !/[\p{L}\p{N}]/u.test(rest) || rest.startsWith("#")) return out;
        const added = visit({ id: `p${++n}`, line: stripMarks(line).trim(), part: rest, claims: [], marked: false, raw: line.trim(), nums: [], where: place.where }, list);
        return added ? out.replace(/\s*$/, (end) => added + end) : out;
      })
      .join("");
  });
}

/** Every part of the guide text with the claims its marks point to. */
export function citedParts(g: Guide): CitedPart[] {
  const out: CitedPart[] = [];
  eachPart(g, (p) => {
    if (p.marked && p.part && p.claims.length > 0) out.push(p);
    return "";
  });
  return out;
}

/** Text of the text sections with no mark after it. */
export function unmarkedParts(g: Guide): CitedPart[] {
  const out: CitedPart[] = [];
  eachPart(g, (p) => {
    if (!p.marked) out.push(p);
    return "";
  });
  return out;
}

/** Replace whole lines of the guide text, found by their text with marks (trimmed). Their indent is kept. */
export function replaceLines<G extends Guide>(g: G, lines: Map<string, string>): G {
  if (lines.size === 0) return g;
  return mapCitable(g, (text) =>
    text
      .split(/(\\n|\n)/)
      .map((line) => {
        const to = lines.get(line.trim());
        return to === undefined ? line : line.slice(0, line.length - line.trimStart().length) + to;
      })
      .join(""),
  );
}

export type RemovedClaim = { claim: Claim; where: string; line: string | null };

/**
 * Take the claims marked removed out of the guide: out of textClaims, every step's, blocker's and alternate method's claims (with their
 * marks, and the marks after them renumbered) and every list of split-off details. Returns them, once each, for the
 * list of removed claims. `lines` gives, for a claim the text pointed to, the line as it was and where it stood.
 */
export function dropRemoved(g: Guide, lines: Map<Claim, { line: string; where: string }> = new Map()): { guide: Guide; removed: RemovedClaim[] } {
  const removed: RemovedClaim[] = [];
  const seen = new Set<string>();
  const bin = (c: Claim, where: string) => {
    if (seen.has(keyOf(c))) return;
    seen.add(keyOf(c));
    const at = lines.get(c);
    removed.push({ claim: c, where: at?.where ?? where, line: at?.line ?? null });
  };
  const kept = new Map<unknown[], number[]>();
  const keep = (list: Claim[], where: string) => {
    let n = 0;
    const out = list.filter((c) => !c.removed);
    kept.set(out, list.map((c) => (c.removed ? 0 : ++n)));
    list.filter((c) => c.removed).forEach((c) => bin(c, where));
    return out;
  };
  const lists: Guide = {
    ...g,
    textClaims: keep(g.textClaims ?? [], "Guide text"),
    steps: g.steps.map((s, i) => ({ ...s, claims: keep(s.claims, `Step ${i + 1}: ${s.title}`) })),
    blockers: g.blockers.map((b) => ({ ...b, claims: keep(b.claims, stripMarks(b.whatYouSee)) })),
    ...(g.alternateMethods && {
      alternateMethods: g.alternateMethods.map((m) => {
        // A method's time or cost whose claim a page contradicts is no longer known.
        const value = <V extends { claim: Claim }>(v: V | null | undefined): V | null => {
          if (!v) return null;
          if (!v.claim.removed) return v;
          bin(v.claim, `Alternate method: ${m.name}`);
          return null;
        };
        return { ...m, claims: keep(m.claims, `Alternate method: ${m.name}`), readyToTest: value(m.readyToTest), cost: value(m.cost) };
      }),
    }),
  };
  const guide = mapCitable(lists, (text, claims) =>
    text.replace(REF_MARK, (_, d: string) => {
      const to = kept.get(claims)?.[Number(d) - 1] ?? Number(d);
      return to ? `[[${to}]]` : "";
    }),
  );
  // Split-off details anywhere in the guide.
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as { splitOff?: Claim[]; text?: string };
    if (Array.isArray(o.splitOff)) {
      o.splitOff.filter((c) => c.removed).forEach((c) => bin(c, `Detail of: ${o.text ?? ""}`));
      o.splitOff = o.splitOff.filter((c) => !c.removed);
    }
    Object.values(v).forEach(walk);
  };
  walk(guide);
  return { guide, removed };
}

/** What a part of the text lacks: claims elsewhere in the guide that prove it, and what no claim proves. */
export type PartFix = { claims: Claim[]; unproven: string };

/**
 * Add marks behind the parts that their own claims do not fully prove (by part id): one for each other claim that
 * proves the rest, and one to a new unverified claim for what nothing proves.
 */
export function fixParts(g: Guide, fixes: Map<string, PartFix>): { guide: Guide; added: Claim[] } {
  const added: Claim[] = [];
  // Own copies of the claim lists, so the guide passed in is not changed.
  const copy: Guide = {
    ...g,
    textClaims: [...(g.textClaims ?? [])],
    steps: g.steps.map((s) => ({ ...s, claims: [...s.claims] })),
    blockers: g.blockers.map((b) => ({ ...b, claims: [...b.claims] })),
    ...(g.alternateMethods && { alternateMethods: g.alternateMethods.map((m) => ({ ...m, claims: [...m.claims] })) }),
  };
  const guide = eachPart(copy, (p, list) => {
    const fix = fixes.get(p.id);
    if (!fix) return "";
    const mark = (c: Claim) => `[[${list.push(c)}]]`;
    const have = new Set(p.claims.map(keyOf));
    const marks = fix.claims.filter((c) => !have.has(keyOf(c))).map(mark);
    if (!fix.unproven) return marks.join("");
    const claim: Claim = {
      id: `u${added.length + 1}`,
      text: fix.unproven,
      sourceUrl: null,
      quote: null,
      endpointUrl: null,
      check: null,
      evidence: { label: "unverified", reason: "no_source", checkedAt: new Date().toISOString(), excerpt: null, endpoint: null, note: "The guide says this, but none of its quotes states it." },
    };
    added.push(claim);
    return [...marks, mark(claim)].join("");
  });
  return { guide, added };
}

export type ReferenceDetail = { label: string; claim: Claim };
export type Reference = Place & {
  n: number;
  claim: Claim;
  /** Details split off this claim because no quote supports them: "2a", "2b". */
  details: ReferenceDetail[];
  /** True when a number in the guide text points here. */
  inText: boolean;
};

export type NumberedGuide = {
  /** The guide with steps in page order and every mark carrying its guide-wide number. */
  guide: Guide;
  references: Reference[];
  /** Per step and per blocker: numbers of its claims that none of its sentences points to. */
  stepSources: number[][];
  blockerSources: number[][];
  /** Per alternate method, in the guide's order: numbers of its claims that its description does not point to. */
  methodSources: number[][];
  /** Per method: the proof numbers of its own time and cost, null when it has none. */
  methodValueRefs: { readyToTest: number | null; cost: number | null }[];
  composio: number;
};

/** Two claims with the same text, source and quote are one claim written in two places. */
const keyOf = (c: Claim) => `${c.text}|${c.sourceUrl}|${c.quote}`;

const NOT_IN_TEXT = "Behind the ratings and times";

export function numberGuide(raw: Guide): NumberedGuide {
  const sorted: Guide = { ...raw, steps: displayOrder(raw.steps) };

  const byKey = new Map<string, Reference>();
  /** Every copy of a claim under its number: copies can read the same after a correction but have lost different details. */
  const copies = new Map<number, Claim[]>();
  const add = (claim: Claim, place: Place, inText: boolean): number => {
    const known = byKey.get(keyOf(claim));
    if (known) {
      copies.get(known.n)!.push(claim);
      return known.n;
    }
    const r: Reference = { ...place, n: byKey.size + 1, claim, details: [], inText };
    byKey.set(keyOf(claim), r);
    copies.set(r.n, [claim]);
    return r.n;
  };

  // Reading order on the page: overview, time and cost, Composio, the rest. Composio's claim is added when the first
  // text after it is reached.
  let composio = 0;
  const addComposio = () => (composio ||= add(raw.composio.claim, { group: "Composio", where: "Composio" }, true));
  const beforeComposio = new Set(["Overview", "Setup difficulty", "Time", "Cost"]);
  const guide = mapCitable(sorted, (text, claims, place) => {
    if (!beforeComposio.has(place.group)) addComposio();
    return text.replace(REF_MARK, (_, d: string) => {
      const c = claims[Number(d) - 1] as Claim | undefined;
      return c ? `[[${add(c, place, true)}]]` : "";
    });
  });
  addComposio();

  // Claims of a step or blocker that its own text does not point to.
  const leftovers = (claims: Claim[], texts: (string | null | undefined)[], place: Place) => {
    const cited = new Set(marksIn(texts.join(" ")));
    return [...new Set(claims.flatMap((c, i) => (cited.has(i + 1) ? [] : [add(c, place, true)])))];
  };
  const stepSources = sorted.steps.map((s, i) =>
    leftovers(s.claims, [s.details, ...(s.clicks ?? []).map((c) => c.text), s.why, s.commonMistake], { group: "Steps", where: `Step ${i + 1}: ${s.title}` }),
  );
  const blockerSources = sorted.blockers.map((b) =>
    leftovers(b.claims, [b.whatYouSee, b.why, b.fix, b.workaround], { group: "What can block you", where: stripMarks(b.whatYouSee) }),
  );
  const methodSources = (sorted.alternateMethods ?? []).map((m) => leftovers(m.claims, [m.description], { group: METHODS, where: `Alternate method: ${stripMarks(m.name)}` }));
  // Each method's own time and cost carry one proof number each, shown beside the value.
  const methodValueRefs = (sorted.alternateMethods ?? []).map((m) => {
    const place = { group: METHODS, where: `Alternate method: ${stripMarks(m.name)}` };
    return { readyToTest: m.readyToTest ? add(m.readyToTest.claim, place, true) : null, cost: m.cost ? add(m.cost.claim, place, true) : null };
  });

  // Everything else the run recorded.
  const rest = (c: Claim | undefined | null, where: string) => c && add(c, { group: NOT_IN_TEXT, where }, false);
  (raw.textClaims ?? []).forEach((c) => rest(c, "Guide text"));
  rest(raw.oauth?.claim, "OAuth support");
  (raw.oauth?.endpointClaims ?? []).forEach((c) => rest(c, "OAuth support"));
  for (const k of FACT_KEYS) rest(raw.facts?.[k]?.claim, FACT_QUESTIONS[k].replace(/\s*\(.*\)\s*$/, ""));
  const stage = { build: "Your own account", beta: "Limited outside users", launch: "Public launch" } as const;
  (raw.stages ?? []).forEach((s) => s.claims.forEach((c) => rest(c, `Who can connect: ${stage[s.stage].toLowerCase()}`)));
  for (const [where, t] of [["Time until your own account connects", raw.time?.ownAccount], ["Time until anyone can connect", raw.time?.outsideUsers]] as const) {
    rest(t?.providerStatedWait?.claim, where);
    rest(t?.developerReportedWait?.claim, where);
    (t?.waitParts ?? []).forEach((p) => rest(p.claim, where));
  }
  (raw.scopes ?? []).forEach((s) => rest(s.claim, `Permission: ${s.name}`));
  (raw.contacts ?? []).forEach((c) => rest(c.claim, `Who to contact: ${c.name}`));

  // Details last, so a detail never takes the place of a claim with the same words.
  const references = [...byKey.values()];
  const seen = new Set(byKey.keys());
  for (const r of references)
    for (const d of copies.get(r.n)!.flatMap((c) => c.splitOff ?? [])) {
      if (seen.has(keyOf(d))) continue;
      seen.add(keyOf(d));
      r.details.push({ label: `${r.n}${String.fromCharCode(97 + r.details.length)}`, claim: d });
    }
  return { guide, references, stepSources, blockerSources, methodSources, methodValueRefs, composio };
}

/** Every claim of a guide once, details included: the list all counts use. */
export const claimsOf = (refs: Reference[]): Claim[] => refs.flatMap((r) => [r.claim, ...r.details.map((d) => d.claim)]);
