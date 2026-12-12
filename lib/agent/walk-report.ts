/**
 * What the one walkthrough agent returns (Aryan, 12 December 2026). The main method's part keeps the sign-up report's
 * fields, so code that reads a sign-up report reads this one too. Then one result per method, then the check of the
 * guide's steps without an account (the longest part, last). Field descriptions say what a field holds; the rules are
 * in the instructions (lib/agent/walkthrough.ts).
 */
import { z } from "zod";
import { ExtraSchema } from "../guide/extras";
import { AGENT_METHOD_STATUSES, GUIDE_VS_SEEN, REACHED, TRY_KINDS, type GuideVsSeen, type Reached, type TryKind } from "../guide/walkthrough";
import { SignupReportSchema } from "./signup";

const describe = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} (${v})`).join("; ");

/** The kinds of try the agent reports beside the steps. Methods have their own results; code writes the create-by-code line. */
export const AGENT_KINDS = (Object.keys(TRY_KINDS) as TryKind[]).filter((k) => k !== "create_by_code" && k !== "other_way");

const LineFields = {
  reached: z.enum(Object.keys(REACHED) as [Reached, ...Reached[]]).describe(`How far the check got: ${describe(REACHED)}.`),
  guide: z.enum(Object.keys(GUIDE_VS_SEEN) as [GuideVsSeen, ...GuideVsSeen[]]).describe(`Does what you saw agree with the guide: ${describe(GUIDE_VS_SEEN)}.`),
  whatWasTried: z.string().describe("What you did, in plain words, with the address."),
  whatHappened: z.string().describe("What you saw, in plain words. Quote the page's own words when they matter."),
  difference: z.string().nullable().describe("Only for differs and adds: what the guide should say instead, or add, in one plain sentence. Null otherwise."),
  proof: z.array(z.string()).describe("The ids of the calls that show it. Empty only when nothing was tried."),
};

export const WalkReportSchema = SignupReportSchema.extend({
  summary: z.string().describe("Three to five plain sentences: what you did in the whole walkthrough and what you found."),
  stoppedAt: z.string().nullable().describe("For the main method: where and why it stopped, in plain words. Null when it reached its goal."),
  label: z.string().describe("For the main method: a tag of at most 40 characters of plain words, what stopped it or what it reached."),
  methods: z
    .array(
      z.object({
        name: z.string().describe("The method's name as on your actions: main, an alternate method's name, or the name you gave one you found."),
        reason: z.string().describe("Why it worked, stopped, or was not tried, in one or two plain sentences."),
        status: z.enum(Object.keys(AGENT_METHOD_STATUSES) as [keyof typeof AGENT_METHOD_STATUSES, ...(keyof typeof AGENT_METHOD_STATUSES)[]]).describe(`${describe(AGENT_METHOD_STATUSES)}.`),
        extras: z.array(ExtraSchema).describe("What you found by trying the method, as the instructions say."),
        proof: z.array(z.string()).describe("The ids of the calls that show the result. Empty only for not_tried."),
      }),
    )
    .describe("One entry for the main method, and one for every other method, as the instructions say."),
  tries: z
    .array(z.object({ kind: z.enum(AGENT_KINDS as [TryKind, ...TryKind[]]), target: z.string().describe("The address checked."), ...LineFields }))
    .describe("Each check from the list in the instructions that is not one of the steps."),
  steps: z.array(z.object({ number: z.number().int(), title: z.string(), ...LineFields })).describe("Every step of the guide, in order, each with what the check without an account found."),
});
export type WalkReport = z.infer<typeof WalkReportSchema>;
