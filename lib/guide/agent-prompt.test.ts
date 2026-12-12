import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { test } from "node:test";
import { agentPrompt } from "./agent-prompt";
import { agentView } from "./agent-view";
import type { Guide } from "./schema";
import { readGuide } from "./store";

const load = async (slug: string) => (await readGuide(slug))!;
const ORIGIN = "https://example.test";

test("the prompt is instructions plus one link to the guide's agent view", async () => {
  const p = agentPrompt(await load("calendly"), ORIGIN);
  assert.ok(p.includes(`${ORIGIN}/guides/calendly.md`));
  assert.match(p, /which way should we try first\?/);
  assert.match(p, /Wait for my answer before you start any way/);
  assert.match(p, /curl -s https:\/\/example\.test\/guides\/calendly\.md/);
  // No facts from the guide: no steps, scopes or redirect addresses.
  assert.doesNotMatch(p, /### Step|scheduled_events|backend\.composio\.dev/);
  // Composio is one possible service, never assumed.
  assert.doesNotMatch(p, /through Composio/);
});

test("every section the prompt names exists in the agent view", async () => {
  const g = await load("calendly");
  const p = agentPrompt(g, ORIGIN);
  const v = agentView(g, `${ORIGIN}/guides/calendly`);
  for (const name of ['"About Calendly"', '"Ways to get access"', '"Problems people hit"', '"What this guide could not confirm"', '"Who to contact when you are stuck"']) {
    assert.ok(p.includes(name), name);
    assert.ok(v.includes(`## ${name.slice(1, -1)}`), name);
  }
  for (const group of ["finished on their own", "were stopped"]) {
    assert.ok(p.includes(`ways its agents ${group}`) || p.includes(`ways where its agents ${group}`), group);
    assert.ok(v.includes(`### Ways our agents ${group}`) || v.includes(`### Ways where our agents ${group}`), group);
  }
  assert.match(p, /"Still needs you"/);
  assert.match(v, /Still needs you:/);
});

test("every saved guide gives a clean prompt and agent view, short enough for an agent to read whole", async () => {
  for (const f of await fs.readdir("data/guides")) {
    const g: Guide = await load(f.replace(/\.json$/, ""));
    if (g.status !== "complete") continue;
    for (const text of [agentPrompt(g, ORIGIN), agentView(g, `${ORIGIN}/guides/${g.slug}`)]) {
      assert.doesNotMatch(text, /\[\[\d+\]\]|undefined|\bnull\b|\[object Object\]/, f);
      assert.doesNotMatch(text, /—/, `${f} has an em dash`);
    }
    assert.ok(agentView(g, "").length < 40_000, `${f} agent view is too long to be read whole`);
  }
});
