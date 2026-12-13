/**
 * Alternate methods (Aryan, 12 December 2026): every route to the provider's users' data other than registering the
 * app in its website, one entry per method. Two sources, kept apart so the page can show both and any disagreement:
 *  - the writer, from the docs: name, description, where, and extra fields it chose (guide.alternateMethods);
 *  - the walkthrough agent, from trying the method: its result and extra fields it chose (walkthrough.methodResults).
 * Code attaches a result to each method from its own facts first: code's registration request (guide.registration,
 * on the method the agent named when it asked for it), the stops code made, the app code saw created, the methods
 * whose time ran out. Then the agent's own report. Methods the agent found itself, and an MCP-only registration that
 * matches no listed method, become methods of their own.
 * Pure: no network, no model. The pages read methodsView.
 */
import type { Claim, Guide, TimeRange } from "./schema";
import { cleanExtras, extraText, type Extra } from "./extras";
import { providerDomain, REGISTRATION_REASONS, type RegistrationCheck } from "./registration";
import { methodName, PERSON_REASONS, PLAYERS, playerOf, sameMethod, TIME_UP_LABEL, type AgentMethodResult, type SignUp } from "./walkthrough";
import { stripMarks } from "./references";

/** A method's own time and cost: a simple value each, with its claim (missing in older guides). */
type MethodValues<C> = { readyToTest?: { range: TimeRange; claim: C } | null; cost?: { value: string; claim: C } | null };
/** One method as the writer writes it. */
export type WriterMethod<C> = { name: string; description: string; where: string; extras?: Extra[]; claims: C[] } & MethodValues<C>;
/** One method as the guide stores it: what the docs say. */
export type StoredMethod<C = Claim> = { id: string; name: string; description: string; where: string; extras: Extra[]; claims: C[] } & MethodValues<C>;

/** A short, stable id from the name: lower-case letters, digits and dashes, unique among `taken`. */
export function methodId(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "method";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** The stored methods from the writer's list: each with its id, its extra fields cleaned, and its own claims. */
export function methodsFromWriter<C>(list: WriterMethod<C>[]): StoredMethod<C>[] {
  const taken = new Set<string>();
  return list.map((m) => {
    const name = m.name.trim().replace(/\s+/g, " ");
    return { id: methodId(name, taken), name, description: m.description, where: m.where.trim(), extras: cleanExtras(m.extras), claims: m.claims, readyToTest: m.readyToTest ?? null, cost: m.cost ?? null };
  });
}

const hostOf = (u: string | null | undefined): string | null => {
  try {
    return new URL((u ?? "").trim()).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
};

/** The same host, or the same registrable domain. A command, or anything that is not an address, is never the same site. */
export function sameSite(where: string, address: string | null | undefined): boolean {
  const a = hostOf(where);
  const b = hostOf(address);
  if (!a || !b) return false;
  if (a === b) return true;
  const d = providerDomain(`https://${a}`);
  return d !== null && d === providerDomain(`https://${b}`);
}

/** The main method and the step check are the guide's own route, never an alternate method. */
const isOwnRoute = (name: string) => sameMethod(name, PLAYERS.sign_up) || sameMethod(name, PLAYERS.browser) || /^main(?: method)?$/i.test(name.trim());

/** The listed method a name means: the same name, the method's id, or a name that holds the other (sameMethod). */
function listedMethod<M extends { id: string; name: string }>(methods: M[], name: string | null | undefined): M | undefined {
  if (!name?.trim()) return undefined;
  const n = methodName(name) ?? name;
  return methods.find((m) => m.name.toLowerCase() === n.toLowerCase() || m.id === n.trim().toLowerCase()) ?? methods.find((m) => sameMethod(m.name, n));
}

/**
 * Where our code's registration request belongs. With the method the agent named when it asked for it: that listed
 * method, the guide's own route (null), or a method of its own when it matches none. Results saved before the agent
 * named methods: the one method whose address has the registration address's host; else, for the provider's MCP
 * server only, a method code makes itself; else the guide's own route.
 */
export function createByCodeTarget(
  methods: Pick<StoredMethod<unknown>, "id" | "name" | "where">[],
  r: Pick<RegistrationCheck, "endpoint" | "metadataUrl" | "mcpOnly" | "method"> | null | undefined,
): { id: string } | { add: string } | null {
  if (!r || !r.endpoint) return null;
  if (r.method) {
    if (isOwnRoute(r.method)) return null;
    const hit = listedMethod(methods, r.method);
    return hit ? { id: hit.id } : { add: methodName(r.method) ?? "MCP server" };
  }
  const host = hostOf(r.endpoint);
  const byHost = host ? methods.filter((m) => hostOf(m.where) === host) : [];
  if (byHost.length === 1) return { id: byHost[0].id };
  return r.mcpOnly ? { add: "MCP server" } : null;
}

/** What our code sent and what came back, for the method's details. The client ID is never shown. */
export type CreateByCode = {
  request: { method: "POST"; url: string; redirectUris: string[] };
  answer: { status: number | null; clientId: "(hidden)" | null; message: string | null };
};
export type MethodResult = {
  status: "worked" | "blocked" | "not_tried" | "neutral";
  label: string;
  /** Whose finding the result comes from: our code, our agent, or none (nothing was tried). */
  by: "code" | "agent" | null;
  /** The agent's own reason for its result, when it gave one. */
  reason?: string;
  /** What our agent found by trying the method (its extra fields), kept apart from what the docs say (the method's extras). */
  found?: Extra[];
  createByCode?: CreateByCode;
};
/** A method for the pages: what the docs say (extras), and what our code and agent found (result). */
export type MethodView = Omit<StoredMethod, "claims" | "readyToTest" | "cost"> & { result: MethodResult; /** Who listed the method: the writer from the docs, our agent, or our code. */ listedBy: "docs" | "agent" | "code" };

const RANK: Record<MethodResult["status"], number> = { worked: 0, blocked: 1, not_tried: 2, neutral: 3 };

/** The result of our code's registration request, as a method's result. */
export function codeResult(r: RegistrationCheck): MethodResult {
  const createByCode: CreateByCode | undefined =
    r.endpoint && r.redirectUri
      ? { request: { method: "POST", url: r.endpoint, redirectUris: [r.redirectUri] }, answer: { status: r.status, clientId: r.result === "allowed" ? "(hidden)" : null, message: r.message } }
      : undefined;
  const base = { by: "code" as const, ...(createByCode ? { createByCode } : {}) };
  switch (r.result) {
    case "allowed":
      return { ...base, status: "worked", label: r.mcpOnly ? "Worked: MCP server only" : "App created" };
    case "refused":
      return { ...base, status: "blocked", label: `Blocked: refused${r.status ? ` (HTTP ${r.status})` : ""}` };
    case "not_checked":
      return { ...base, status: "not_tried", label: `Not tried: ${r.reason ? REGISTRATION_REASONS[r.reason] : "no request was sent"}` };
    case "not_offered":
      return { ...base, status: "neutral", label: "Not offered" };
    default:
      return { ...base, status: "neutral", label: "No clear answer" };
  }
}

type AgentFacts = Pick<SignUp, "calls" | "appCreatedAt" | "wayStops" | "notTried" | "timeUp">;

/** What code's own facts from the agent's run say about one method, or null when they say nothing. */
export function agentResult(m: Pick<StoredMethod<unknown>, "id" | "name">, s: AgentFacts | null | undefined): MethodResult | null {
  if (!s) return null;
  const mine = (n: string | null | undefined) => !!n && (listedMethod([m], n) !== undefined);
  const calls = s.calls.filter((c) => playerOf(c) !== PLAYERS.create_by_code && mine(c.method));
  if ((s.appCreatedAt && calls.some((c) => c.id === s.appCreatedAt)) || calls.some((c) => c.key === "App registered")) return { status: "worked", label: "App registered", by: "agent" };
  if (calls.some((c) => c.key === "Account created")) return { status: "worked", label: "Account created", by: "agent" };
  const stop = Object.entries(s.wayStops ?? {}).find(([name]) => mine(name))?.[1];
  if (stop) return { status: "blocked", label: `Blocked: needs ${PERSON_REASONS[stop.reason].replace(/ \(.*\)$/, "")}`, by: "agent" };
  if (calls.some((c) => c.key === "A person is needed here")) return { status: "blocked", label: "Blocked: a person is needed", by: "agent" };
  if ((s.timeUp ?? []).some((n) => mine(n))) return { status: "not_tried", label: TIME_UP_LABEL, by: "agent" };
  const notTried = (s.notTried ?? []).find((n) => mine(n.name));
  if (notTried) return { status: "not_tried", label: notTried.reason ? `Not tried: ${notTried.reason}` : "Not tried", by: null };
  if (calls.length) return { status: "neutral", label: `Tried ${calls.length} ${calls.length === 1 ? "action" : "actions"}`, by: "agent" };
  return null;
}

/** The agent's own report on a method, as a result. Worked and blocked count only with proof among its real calls. */
export function reportedResult(r: AgentMethodResult, callIds: Set<string>): MethodResult | null {
  const reason = r.reason.trim().replace(/\s+/g, " ");
  const found = cleanExtras(r.extras);
  const more = { by: "agent" as const, ...(reason ? { reason } : {}), ...(found.length ? { found } : {}) };
  if (r.status === "not_tried") return { ...more, status: "not_tried", label: "Not tried" };
  if (!r.proof.some((id) => callIds.has(id))) return null;
  return r.status === "worked" ? { ...more, status: "worked", label: "Worked" } : { ...more, status: "blocked", label: "Blocked" };
}

const origin = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return u;
  }
};

/**
 * The alternate methods for the pages, each with its result, ordered worked, blocked, not tried, neutral. Pass the
 * guide from numberGuide to get descriptions with the page's proof numbers. Guides from before alternate methods
 * existed give an empty list (their otherWays and routes stay as they are).
 */
export function methodsView(g: {
  alternateMethods?: StoredMethod<unknown>[];
  registration?: RegistrationCheck | null;
  walkthrough?: { signUp?: AgentFacts; methodResults?: AgentMethodResult[] } | null;
}): MethodView[] {
  if (!g.alternateMethods) return [];
  const methods: Omit<MethodView, "result">[] = g.alternateMethods.map(({ claims: _c, readyToTest: _t, cost: _k, ...m }) => ({ ...m, extras: m.extras ?? [], listedBy: "docs" as const }));
  const taken = new Set(methods.map((m) => m.id));
  const s = g.walkthrough?.signUp;
  const reports = g.walkthrough?.methodResults ?? [];

  // Code's registration request, on its method; a method of its own, written from the provider's answer, when it matches none.
  const r = g.registration ?? null;
  const target = createByCodeTarget(methods, r);
  let codeId = target && "id" in target ? target.id : null;
  if (r?.endpoint && target && "add" in target) {
    codeId = methodId(target.add, taken);
    const where = origin(r.endpoint);
    const said = r.metadataUrl ? `The provider's settings at ${r.metadataUrl} name a registration address` : "The provider publishes a registration address";
    methods.push({
      id: codeId,
      name: target.add,
      description: `${said}${r.mcpOnly ? " for its MCP server" : ""}: ${r.endpoint}.`,
      where,
      extras: [{ label: "Registration address", type: "link", value: r.endpoint }, ...(r.mcpOnly ? [{ label: "For the MCP server only", type: "yes_no", value: "yes" }] : [])],
      listedBy: "code",
    });
  }

  // Methods the agent found itself: named on its actions or in its report, matching no listed method and not the guide's own route.
  const named = [...(s?.calls ?? []).filter((c) => playerOf(c) !== PLAYERS.create_by_code).map((c) => methodName(c.method)), ...reports.map((x) => methodName(x.name))];
  for (const n of named) {
    if (!n || isOwnRoute(n) || listedMethod(methods, n)) continue;
    const first = (s?.calls ?? []).find((c) => c.method && sameMethod(c.method, n) && typeof c.input.url === "string");
    methods.push({ id: methodId(n, taken), name: n, description: "Our agent found this method itself; the guide's sources do not list it.", where: first ? origin(String(first.input.url)) : "", extras: [], listedBy: "agent" });
  }

  const code = r ? codeResult(r) : null;
  const callIds = new Set((s?.calls ?? []).map((c) => c.id));
  const out = methods.map((m): MethodView => {
    const mineByCode = code !== null && m.id === codeId;
    const report = reports.find((x) => listedMethod([m], x.name) !== undefined);
    const fromReport = report ? reportedResult(report, callIds) : null;
    // Code's facts first; the agent's own report decides only where code's facts say nothing more than that it acted.
    const facts = [mineByCode ? code : null, agentResult(m, s)].filter((x): x is MethodResult => x !== null).sort((a, b) => RANK[a.status] - RANK[b.status])[0] ?? null;
    // A "not tried" from code alone (by none: code only saw no action) gives way to the agent's own report on the method.
    const codeOnlyUntried = facts?.status === "not_tried" && facts.by === null;
    const best = facts && facts.status !== "neutral" && !(codeOnlyUntried && fromReport) ? facts : (fromReport ?? facts ?? { status: "not_tried" as const, label: "Not tried", by: null });
    // The agent's reason and findings, and code's request and answer, stay with the method whichever result is shown.
    const result: MethodResult = {
      ...best,
      ...(fromReport?.reason && !best.reason ? { reason: fromReport.reason } : {}),
      ...(fromReport?.found && !best.found ? { found: fromReport.found } : {}),
      ...(mineByCode && code?.createByCode && !best.createByCode ? { createByCode: code.createByCode } : {}),
    };
    return { ...m, result };
  });
  return out.map((m, i) => ({ m, i })).sort((a, b) => RANK[a.m.result.status] - RANK[b.m.result.status] || a.i - b.i).map(({ m }) => m);
}

/** A method as the walkthrough agent is told about it: name, where, what the docs say, and the writer's extra fields. */
export type MethodHint = { name: string; where: string; description: string; extras: string[] };

/** Every method the walkthrough agent is to try: the alternate methods, or the route list of older guides. */
export function methodHints(g: Pick<Guide, "alternateMethods" | "routes">): MethodHint[] {
  if (g.alternateMethods) {
    return g.alternateMethods.map((m) => ({ name: m.name, where: m.where, description: stripMarks(m.description).replace(/\s*\n\s*/g, " ").trim(), extras: (m.extras ?? []).map((e) => `${e.label}: ${extraText(e)}`) }));
  }
  return (g.routes ?? []).map((r) => ({ name: r.name, where: r.where, description: "", extras: [`Gives: ${r.gives.replaceAll("_", " ")}`, ...(r.needs.length ? [`Needs: ${r.needs.join(", ")}`] : [])] }));
}
