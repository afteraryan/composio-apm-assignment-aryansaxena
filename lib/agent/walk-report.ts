/**
 * What the one walkthrough agent returns (Aryan, 13 December 2026, docs/WALKTHROUGH-PROMPT.md Part 4). Each field's
 * description is the only place its meaning is written: the instructions (lib/agent/walkthrough.ts) do not repeat it.
 * Order: the summary, the primary method's part without signing in, the differences from the guide, then the methods
 * (the longest part, last).
 */
import { z } from "zod";
import { ExtraSchema } from "../guide/extras";

/** The method statuses, defined once here. */
export const WALK_METHOD_STATUSES = {
  worked: "the method was finished by giving what it promises, as your job says",
  blocked: "the method was finished by something you could not get past, as your job says",
  not_tried: "the run ended before you reached this method",
} as const;
const describe = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} (${v})`).join("; ");

export const WalkReportSchema = z.object({
  summary: z.string().describe("Three to five plain sentences: what you did in the whole walkthrough and what you found."),
  primaryWithoutSigningIn: z
    .object({
      finished: z.boolean().describe("Yes when the primary method was finished with no account."),
      accountStep: z.number().int().nullable().describe("The number of the step that needed an account, where you moved to signing in. Null when finished is yes."),
      pageNote: z.string().nullable().describe("One plain sentence: what the page at that step asked for, or why you could not go on there. Null when finished is yes."),
      pageAsked: z.enum(["sign_in", "refused", "bot_check", "no_sign_in"]).nullable().describe("The kind: sign_in (the page asks to sign in or create an account), refused (you tried to create an account and the site would not create it), bot_check (a bot check), or no_sign_in (there is no way to sign in here). Null when finished is yes."),
      proof: z.array(z.string()).describe("The ids of the calls that show it."),
    })
    .describe("How the primary method's part without signing in went. The primary method's entry under methods gives its final result."),
  differences: z
    .array(
      z.object({
        method: z.number().int().describe("The number of the method it is about, as your job numbers the methods."),
        step: z.number().int().nullable().describe("The number of the guide step it is about, or null when it is about no step."),
        difference: z.string().describe("What the guide should say instead, or add, in one plain sentence."),
        proof: z.array(z.string()).describe("The ids of the calls that show it."),
      }),
    )
    .describe("Differences from the guide: each thing you saw that contradicts the guide or that the guide does not say. Empty when there are none."),
  methods: z
    .array(
      z.object({
        name: z.string().describe("The method's name: primary, an alternate method's name as listed, or the name you gave a method you found."),
        reason: z.string().describe("What happened, in one or two plain sentences, naming what you saw."),
        status: z.enum(Object.keys(WALK_METHOD_STATUSES) as [keyof typeof WALK_METHOD_STATUSES, ...(keyof typeof WALK_METHOD_STATUSES)[]]).describe(`${describe(WALK_METHOD_STATUSES)}.`),
        extras: z.array(ExtraSchema).describe("What you found by trying the method that a developer would weigh: what it really gave, what it really needed, how long it took. Empty when you found nothing more."),
        proof: z.array(z.string()).describe("The ids of the calls that show the result."),
      }),
    )
    .describe("One entry for each method, in the order you tried them."),
});
export type WalkReport = z.infer<typeof WalkReportSchema>;

/** Is this method name the primary method ("primary", or "main" from runs before 13 December 2026)? */
export const isPrimaryName = (name: string) => /^(?:primary|main)(?: method)?$/i.test(name.trim());
