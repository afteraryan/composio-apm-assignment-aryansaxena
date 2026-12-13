/**
 * The last step of Part 1 when Composio can connect the provider: "Use your auth config in your code".
 *
 * Creating an auth config in Composio does nothing until the developer's code passes its ID when it creates a session.
 * The code samples follow Composio's docs page COMPOSIO_CUSTOM_APP_DOCS (Python, TypeScript and API), with the
 * provider's toolkit slug in place of the docs' example. They are made here from a template, never written by the model.
 */
import { composioSupport } from "./composio-support";
import type { ComposioAnswer, Guide, GuideStep } from "./schema";

export const COMPOSIO_CUSTOM_APP_DOCS = "https://docs.composio.dev/docs/authentication/custom-app-vs-managed-app";
export const SESSION_CODE_TITLE = "Use your auth config in your code";

export type SessionSample = { label: "Python" | "TypeScript" | "API"; code: string };

/** The three samples for one toolkit slug, for example "slack" or "gmail". */
export function sessionSamples(toolkit: string): SessionSample[] {
  const t = toolkit.toLowerCase();
  const id = exampleConfigId(t);
  // TypeScript needs quotes around a key that is not a plain name.
  const tsKey = /^[a-z_][a-z0-9_]*$/.test(t) ? t : JSON.stringify(t);
  return [
    {
      label: "Python",
      code: `import asyncio
from composio import AsyncComposio

async def main():
    async with AsyncComposio() as composio:
        session = await composio.create(
            user_id="user_123",
            auth_configs={"${t}": "${id}"},
        )

asyncio.run(main())`,
    },
    {
      label: "TypeScript",
      code: `import { Composio } from "@composio/core";

const composio = new Composio();
const session = await composio.create("user_123", {
  authConfigs: { ${tsKey}: "${id}" },
});`,
    },
    {
      label: "API",
      code: `curl -X POST https://backend.composio.dev/api/v3.1/tool_router/session \\
  -H "x-api-key: $COMPOSIO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "user_id": "user_123",
    "auth_configs": {"${t}": "${id}"}
  }'`,
    },
  ];
}

/** The example auth config ID used in the samples. */
export function exampleConfigId(toolkit: string): string {
  return `ac_your_${toolkit.toLowerCase().replace(/[^a-z0-9_]/g, "_")}_config`;
}

/** Composio's toolkit slug for the provider, from its toolkit page URL, e.g. "slack" from .../toolkits/slack. */
export function toolkitSlugOf(c: Pick<ComposioAnswer, "toolkitUrl">): string | null {
  const m = c.toolkitUrl?.match(/\/toolkits\/([a-z0-9_-]+)\/?$/i);
  return m && m[1] !== "managed-auth" ? m[1].toLowerCase() : null;
}

/** True when Composio can connect this provider's OAuth app (with its shared app or with the developer's own). */
export function composioConnects(c: Pick<ComposioAnswer, "managedOAuth" | "toolkitUrl" | "relatedToolkits" | "support">): boolean {
  const s = composioSupport(c);
  return (s === "shared_app" || s === "own_app") && !!toolkitSlugOf(c);
}

const STAGE_ORDER = { build: 0, beta: 1, launch: 2 } as const;

/** Step numbers as the page shows them: steps sorted by stage, keeping their order inside a stage. */
export function displayOrder<T extends Pick<GuideStep, "stage">>(steps: T[]): T[] {
  return steps
    .map((s, i) => ({ s, i }))
    .sort((a, b) => STAGE_ORDER[a.s.stage] - STAGE_ORDER[b.s.stage] || a.i - b.i)
    .map((x) => x.s);
}

/** The writer's auth config step, by its role only (no guessing from the title). */
const isAuthConfigStep = (s: GuideStep) => s.role === "auth_config";

/**
 * Add the "Use your auth config in your code" step at the end of Part 1, and make the auth config step say to copy
 * the ID that starts with ac_. Does nothing when Composio cannot connect the provider, when there are no build steps,
 * or when the step is already there. Returns a new step list in page order.
 */
export function withSessionCodeStep(g: Pick<Guide, "steps" | "composio" | "provider">, appName: string): GuideStep[] {
  const toolkit = toolkitSlugOf(g.composio);
  const steps = displayOrder(g.steps.filter((s) => !s.sessionCode));
  if (!toolkit || !composioConnects(g.composio) || !steps.some((s) => s.stage === "build")) return displayOrder(g.steps);
  const lastBuild = steps.map((s) => s.stage).lastIndexOf("build");
  const codeN = lastBuild + 2;
  const found = steps.findIndex(isAuthConfigStep);
  // Position of the auth config step once the code step is in.
  const configAt = found > lastBuild ? found + 1 : found;
  const shared = g.composio.managedOAuth === "yes";
  const step: GuideStep = {
    title: SESSION_CODE_TITLE,
    stage: "build",
    owner: "you",
    details: "",
    url: COMPOSIO_CUSTOM_APP_DOCS,
    commonMistake: "Accounts connected before this change keep using the old config. Reconnect them.",
    actions: [{ text: "Pass the auth config ID when your code creates a Composio session." }],
    condition: null,
    costText: null,
    timeText: "5 minutes",
    time: { min: 5, max: 5, unit: "minutes" },
    images: [],
    draft: null,
    claims: [],
    clicks: [
      {
        text: `Pass the ID when you create a session. Replace \`${exampleConfigId(toolkit)}\` with your ID${configAt >= 0 ? ` from step ${configAt + 1}` : ""}.`,
        paste: null,
      },
    ],
    why: `Creating the auth config does nothing on its own. Composio uses it only when your code passes its ID.${shared ? ` Without this step, your users still connect through Composio's shared ${appName} app.` : ""}`,
    finishedWhen: `a new user who connects ${appName} sees your app's name on the consent screen, not Composio's.`,
    role: null,
    sessionCode: { toolkit },
  };
  const out = [...steps.slice(0, lastBuild + 1), step, ...steps.slice(lastBuild + 1)];
  if (configAt >= 0) {
    out[configAt] = {
      ...out[configAt],
      finishedWhen: `the auth config is listed with an ID that starts with \`ac_\`. Copy that ID; you need it in step ${codeN}.`,
    };
  }
  return out;
}
