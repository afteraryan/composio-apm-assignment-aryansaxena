/**
 * Prints everything the walkthrough agent reads, from the code, in the layout of docs/WALKTHROUGH-PROMPT.md, for a
 * saved guide. It calls no model and opens no browser. Diff its output with the doc to check the code says what was
 * agreed: npx tsx scripts/print-walkthrough-prompt.ts <guide.json> out.md
 */
import fs from "node:fs";
import path from "node:path";
import type { Guide } from "../lib/guide/schema";
import { walkMessage, type WalkMode } from "../lib/agent/browser-agent";
import { WALKTHROUGH_SYSTEM, walkthroughData } from "../lib/agent/walkthrough";
import { methodHints } from "../lib/guide/alternate-methods";
import { DEFAULT_REDIRECT } from "../lib/agent/registration";
import { WalkReportSchema } from "../lib/agent/walk-report";
import { jsonSchemaFor } from "../lib/agent/sdk";
import { closedText, noSuchMethodText, stopRefusal, noWayStops, recordStop, wayShown } from "../lib/agent/signup-rules";
import { PLAYERS } from "../lib/guide/walkthrough";

const [guideFile, outFile = "walkthrough-prompt.printed.md"] = process.argv.slice(2);
if (!guideFile) throw new Error("Give a guide file, for example data/guides/typeform.json");
const g = JSON.parse(fs.readFileSync(guideFile, "utf8")) as Guide;
const src = fs.readFileSync(path.join("lib", "agent", "browser-agent.ts"), "utf8").replace(/\r\n/g, "\n");

const methods = methodHints(g);
const redirectUri = g.composio.redirectUri ?? DEFAULT_REDIRECT;
const startUrl = g.provider.developerConsoleUrl ?? g.provider.website ?? g.provider.developerDocsUrl ?? "";
const walk: WalkMode = { system: WALKTHROUGH_SYSTEM, data: walkthroughData(g, methods), provider: g.provider.name, methods: methods.map((m) => m.name), sites: [], domains: [], redirectUri, maxUsd: 2 };
const message = walkMessage(startUrl, "<this run's Gmail address>", "<the Gmail address without the + part>", walk);

// Tool descriptions, as written in browser-agent.ts.
const tools = [...src.matchAll(/tool\(\s*"([a-z_]+)",\s*(["`])([\s\S]*?)\2,/g)].map((m) => `- **${m[1]}**: ${m[3].replace(/\$\{W\}/g, "1280").replace(/\$\{H\}/g, "860")}`);
const as = 'as "Say which method and step each action is for" says.';
const fieldNotes = [`- The guide step whose instructions this action carries out, ${as}`, `- The part of the setup this action works on, ${as}`, `- The number of the method this action is for, ${as} (every tool takes it)`, "- The registration address, exactly as written in the page or settings file you read."];

// The answer format: each field with its description.
type Js = { type?: string | string[]; enum?: (string | null)[]; description?: string; properties?: Record<string, Js>; items?: Js; anyOf?: Js[] };
const lines: string[] = [];
const kindOf = (s: Js): string => {
  const inner = s.anyOf?.find((x) => x.type !== "null") ?? s;
  const nullable = !!s.anyOf?.some((x) => x.type === "null") || (Array.isArray(s.type) && s.type.includes("null")) || !!s.enum?.includes(null);
  const base = inner.enum ? `one of: ${inner.enum.filter((e) => e !== null).join(", ")}` : inner.type === "array" ? "list" : inner.type === "boolean" ? "yes or no" : String(Array.isArray(inner.type) ? inner.type.filter((x) => x !== "null")[0] : inner.type);
  return nullable ? `${base}, or null` : base;
};
const walkSchema = (s: Js, name: string, depth: number) => {
  const inner = s.anyOf?.find((x) => x.type !== "null") ?? s;
  const desc = s.description ?? inner.description;
  lines.push(`${"  ".repeat(depth)}- **${name}** (${kindOf(s)})${desc ? `: ${desc}` : ""}`);
  const props = inner.type === "array" ? inner.items?.properties : inner.properties;
  for (const [k, v] of Object.entries(props ?? {})) walkSchema(v, k, depth + 1);
};
for (const [k, v] of Object.entries((jsonSchemaFor(WalkReportSchema) as Js).properties ?? {})) walkSchema(v, k, 0);

// Messages code adds during the run.
const stop = { reason: "human_check" as const, text: "<stop reason>" };
const w = noWayStops();
recordStop(w, "<method>", "https://example.com/signup", stop);
const refusals = [...new Set([...src.matchAll(/"(Refused: [^"]*)"/g)].map((m) => m[1]))].filter((r) => !/test values in your instructions|is closed|person is needed/.test(r));

const out = `# Part 1: The system prompt

${WALKTHROUGH_SYSTEM}

---

# Part 2: The user message

${message}

---

# Part 3: The tool descriptions

${tools.join("\n")}

${fieldNotes.join("\n")}

---

# Part 4: The answer format

${lines.join("\n")}

---

# Part 5: Messages code adds during the run

- When a method gets its first action: \`Method <number> starts now.\`
- After a page opens: \`Code's verdict on this page: <verdict>.\`
- When a link opens a new tab: \`A new tab opened, and you are now in it. Its address: <address>\`
- After finish_method: \`Recorded: this method is finished.\`
- When code finds a CAPTCHA, phone, card or file field: \`${closedText(wayShown("<method>", 0).replace("0", "<number>"), stop, true)}\`
- When an action names a method number that is not in the list: \`${noSuchMethodText("<number>", ["", "", ""])}\`
- When the agent acts again on a closed method: \`${stopRefusal({ tool: "left_click", way: "<method>", shown: wayShown("<method>", 0).replace("0", "<number>"), pageUrl: "https://example.com/other" }, w, true)}\`
- When the agent acts on a page where a person is needed: \`${stopRefusal({ tool: "left_click", way: PLAYERS.primary, pageUrl: "https://example.com/signup" }, w, true)}\`
${refusals.map((r) => `- \`${r}\``).join("\n")}
`;
fs.writeFileSync(outFile, out, "utf8");
console.log(`Wrote ${outFile} (${out.length} characters)`);
