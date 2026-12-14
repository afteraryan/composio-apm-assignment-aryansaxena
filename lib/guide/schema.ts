/**
 * The data contract for OAuth setup guides.
 *
 * Two layers:
 *  1. What the research agent writes (AgentGuideSchema). Claims here have no evidence label,
 *     because the model is never allowed to declare its own evidence.
 *  2. What is stored and shown (Guide). Our code adds an evidence label to every claim, the
 *     computed difficulty, the Composio answer, the checker results and run details.
 *
 * The UI should only read the `Guide` type and the `RunEvent` type.
 */
/** The roles a step can have. account: the developer gets or signs in to their account at the provider. create_app: the
 * step creates the OAuth app at the provider. auth_config and connect_account: the two Composio steps. */
export const STEP_ROLES = ["account", "create_app", "auth_config", "connect_account"] as const;
export type StepRole = (typeof STEP_ROLES)[number];
/** The two roles of Composio's own steps. */
export const isComposioRole = (r: string | null | undefined) => r === "auth_config" || r === "connect_account";
import { z } from "zod";
import { ConsoleLookSchema } from "./console-look";
import { RegistrationCheckSchema } from "./registration";
import { WalkthroughSchema } from "./walkthrough";
import { RouteSchema } from "./routes";
import { ExtraSchema } from "./extras";
import { MethodAccessSchema } from "./method-access";
import type { RunUsage } from "../spend/usage";
import { COMPOSIO_SUPPORT_KINDS, type ComposioSupport } from "./composio-support";

// ---------------------------------------------------------------------------
// Claims and evidence
// ---------------------------------------------------------------------------

/**
 * Evidence labels, strongest first. Always computed by code, never chosen by the model.
 * - quote_confirmed: the claim has a verbatim quote and our code found it in the raw text of the cited page.
 *   Stored value only. What is shown depends also on the second check: see lib/guide/display-label.ts.
 * - endpoint_checked: our code made an unauthenticated GET request that establishes the fact (URL, status and date recorded).
 * - source_cited: a source URL is given, but code could not confirm the quote (see `EvidenceReason` for why).
 * - unverified: the agent's inference or memory, with no source. Shown as an open question.
 * - tested_by_person: no longer used and never shown. Kept so saved guides, whose counts name it, still load.
 * A page read is never called a test.
 */
export const EVIDENCE_LABELS = [
  "tested_by_person",
  "quote_confirmed",
  "endpoint_checked",
  "source_cited",
  "unverified",
] as const;
export const EvidenceLabelSchema = z.enum(EVIDENCE_LABELS);
export type EvidenceLabel = z.infer<typeof EvidenceLabelSchema>;

/**
 * Why a claim got its label. Lets the page say exactly what happened.
 * - quote_found: quote found on a readable page.
 * - quote_not_found: the page was readable, but the quote was not in it (often a paraphrase).
 * - page_not_checkable: the page returned no readable text (rendered by script, blocked, empty, error).
 * - no_quote: a source URL was given without a quote.
 * - no_source: no source URL at all.
 * - endpoint_response: our code requested the endpoint and recorded the response.
 */
export const EVIDENCE_REASONS = [
  "quote_found",
  "quote_not_found",
  "page_not_checkable",
  "no_quote",
  "no_source",
  "endpoint_response",
] as const;
export const EvidenceReasonSchema = z.enum(EVIDENCE_REASONS);
export type EvidenceReason = z.infer<typeof EvidenceReasonSchema>;

/** A record of one unauthenticated GET request made by our code. */
export const EndpointCheckSchema = z.object({
  url: z.string(),
  /** HTTP status, or null if the request failed (see `error`). */
  status: z.number().nullable(),
  contentType: z.string().nullable(),
  /** First few hundred characters of the response body. */
  bodyExcerpt: z.string(),
  error: z.string().nullable(),
  checkedAt: z.string(),
});
export type EndpointCheck = z.infer<typeof EndpointCheckSchema>;

/** A claim as the research agent writes it. */
export const ClaimInputSchema = z.object({
  text: z.string().describe("One plain factual statement."),
  sourceUrl: z
    .string()
    .nullable()
    .describe("URL of the page that supports the statement. Null if it comes from your own inference or memory."),
  quote: z
    .string()
    .nullable()
    .describe(
      "Copied character for character from that page, as the quote rule says. Null if there is no source.",
    ),
  endpointUrl: z
    .string()
    .nullable()
    .describe("If this fact was established with check_endpoint, the exact URL you checked. Otherwise null."),
});
export type ClaimInput = z.infer<typeof ClaimInputSchema>;

/** Result of the separate checker pass on a sampled claim. */
/** contradicted: the claim's own source states the opposite. Added 2026-12-11; such a claim is removed from the guide (see removedClaims). */
export const CHECK_VERDICTS = ["supported", "partly_supported", "not_supported", "contradicted"] as const;
export const ClaimCheckSchema = z.object({
  verdict: z.enum(CHECK_VERDICTS),
  /** One line explaining the verdict. */
  reason: z.string(),
  model: z.string(),
  checkedAt: z.string(),
});
export type ClaimCheck = z.infer<typeof ClaimCheckSchema>;

export const EvidenceSchema = z.object({
  label: EvidenceLabelSchema,
  reason: EvidenceReasonSchema,
  /** When our code ran the check (ISO date-time). */
  checkedAt: z.string(),
  /** Text around the quote on the page, when the quote was found. */
  excerpt: z.string().nullable(),
  /** Set when label is endpoint_checked. */
  endpoint: EndpointCheckSchema.nullable(),
  /** Plain note for the page, for example "Page returned no readable text (likely rendered by JavaScript)". */
  note: z.string().nullable(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

/** What the correction step did to a claim. */
export const CORRECTION_KINDS = ["better_quote", "split", "unverified", "unknown"] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];

/** A claim as stored: the agent's claim plus our evidence and, if sampled, the checker's verdict. */
const BaseClaimSchema = ClaimInputSchema.extend({
  /** Stable id within one guide, for example "c12". */
  id: z.string(),
  evidence: EvidenceSchema,
  /** Null unless this claim was checked by the second checker. */
  check: ClaimCheckSchema.nullable(),
  /** Set when the claim was changed after the second check: the text as the agent first wrote it. */
  originalText: z.string().optional(),
  /** Set with originalText: why the checker said the first text went beyond its quote. */
  correctionReason: z.string().optional(),
  /** What the correction step did. Absent on claims it did not touch. */
  correctionKind: z.enum(CORRECTION_KINDS).optional(),
  /** Set when a second quote supports the claim together with the first one: text beside it, or a better_quote. */
  extraQuote: z.object({ sourceUrl: z.string(), quote: z.string() }).optional(),
  /** Set when a better quote replaced the first one (better_quote): the first quote and its source. */
  previousQuote: z.object({ sourceUrl: z.string().nullable(), quote: z.string() }).optional(),
  /**
   * Set during a run when a page the run read states the opposite of this claim, with that page and its passage. Code
   * then takes the claim out of the guide and lists it under removedClaims, so a saved guide never shows one with it.
   */
  removed: z.object({ reason: z.string(), sourceUrl: z.string().nullable(), quote: z.string().nullable() }).optional(),
});
export const ClaimSchema = BaseClaimSchema.extend({
  /** Details removed from this claim because no quote supports them. Always unverified, never silently dropped. */
  splitOff: z.array(BaseClaimSchema.extend({ splitNote: z.string() })).optional(),
});
export type Claim = z.infer<typeof ClaimSchema>;

// ---------------------------------------------------------------------------
// Building blocks shared by the agent output and the stored guide
// ---------------------------------------------------------------------------

export const ANSWERS = ["yes", "no", "unknown"] as const;
export const AnswerSchema = z.enum(ANSWERS);
export type Answer = z.infer<typeof AnswerSchema>;

/**
 * The fixed facts that drive the difficulty rating (see lib/guide/difficulty.ts).
 * Keys are stable; the questions are what the page shows.
 */
export const FACT_QUESTIONS = {
  selfServeCreate: "Can a developer create the OAuth app on their own, without contacting the provider?",
  ownAccountWorksImmediately:
    "Does the app work with the developer's own account without the provider having to act? (A short automatic delay after creation is a wait, not a provider action: answer yes.)",
  userCapBeforeReview: "Is there a cap on users, installs or workspaces until the provider reviews the app?",
  reviewBeforeOutsideUsers:
    "Must the provider review the app before any outside user can connect? (A review that is only needed for an optional marketplace or directory listing does not count: answer no.)",
  optionalListingReview:
    "Is there an optional public listing (marketplace or app directory) that needs its own review, while outside users can connect without it?",
  securityAssessment: "Does the review require a security assessment or security questionnaire?",
  paidAudit: "Does the review require a paid third-party security audit?",
  businessVerification: "Does the developer need to verify their business or legal entity?",
  privacyPolicyRequired: "Is a public privacy policy URL required?",
  demoVideoRequired: "Is a demo video or screencast required for review?",
  customerAdminApproval: "Must each customer's admin approve or install the app before their users can connect?",
  partnerOrSalesRequired: "Is a partner agreement, an application to a partner programme or a sales contact required before real customers can connect?",
  paidPlanRequired: "Must the developer pay the provider (a paid developer plan or per-connection fees) to serve real customers?",
} as const;
export type FactKey = keyof typeof FACT_QUESTIONS;
export const FACT_KEYS = Object.keys(FACT_QUESTIONS) as FactKey[];

function factSchema<C extends z.ZodTypeAny>(claim: C) {
  return z.object({ answer: AnswerSchema, claim });
}

function factsSchema<C extends z.ZodTypeAny>(claim: C) {
  const f = factSchema(claim);
  return z.object({
    selfServeCreate: f.describe(FACT_QUESTIONS.selfServeCreate),
    ownAccountWorksImmediately: f.describe(FACT_QUESTIONS.ownAccountWorksImmediately),
    userCapBeforeReview: f.describe(FACT_QUESTIONS.userCapBeforeReview),
    reviewBeforeOutsideUsers: f.describe(FACT_QUESTIONS.reviewBeforeOutsideUsers),
    optionalListingReview: f.describe(FACT_QUESTIONS.optionalListingReview),
    securityAssessment: f.describe(FACT_QUESTIONS.securityAssessment),
    paidAudit: f.describe(FACT_QUESTIONS.paidAudit),
    businessVerification: f.describe(FACT_QUESTIONS.businessVerification),
    privacyPolicyRequired: f.describe(FACT_QUESTIONS.privacyPolicyRequired),
    demoVideoRequired: f.describe(FACT_QUESTIONS.demoVideoRequired),
    customerAdminApproval: f.describe(FACT_QUESTIONS.customerAdminApproval),
    partnerOrSalesRequired: f.describe(FACT_QUESTIONS.partnerOrSalesRequired),
    paidPlanRequired: f.describe(FACT_QUESTIONS.paidPlanRequired),
  });
}

/** A time range. Null min or max means unknown; never a guess. */
export const TimeRangeSchema = z.object({
  min: z.number().nullable(),
  max: z.number().nullable(),
  unit: z.enum(["minutes", "hours", "days", "weeks"]),
});
export type TimeRange = z.infer<typeof TimeRangeSchema>;

export const WAIT_KINDS = ["review", "beta_approval", "activation_delay", "billing_cycle", "other"] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];
export const WAIT_GATES = ["own_account", "beta", "public_launch"] as const;
export type WaitGate = (typeof WAIT_GATES)[number];
export const WAIT_STATED_BY = ["provider_docs", "provider_staff_post", "developer_report"] as const;
export type WaitStatedBy = (typeof WAIT_STATED_BY)[number];

/** One wait the provider or a developer describes. A time estimate holds a list of these. */
function waitPartSchema<C extends z.ZodTypeAny>(claim: C) {
  return z.object({
    kind: z
      .enum(WAIT_KINDS)
      .describe("review: the provider reviews the app. beta_approval: approval to enter a limited beta. activation_delay: an automatic delay after creation. billing_cycle: a delay tied to billing or plan periods. other."),
    gates: z.enum(WAIT_GATES).describe("Which stage this wait holds up: own_account, beta (limited outside users) or public_launch (anyone)."),
    range: TimeRangeSchema.nullable().describe("The figure with its unit, or null if the source gives none."),
    statedBy: z.enum(WAIT_STATED_BY).describe("provider_docs: the provider's documentation. provider_staff_post: an employee of the provider on a forum or issue. developer_report: any other developer."),
    sourceDate: z.string().nullable().describe("The date or year its claim's quote shows, else null."),
    claim,
  });
}

function timeEstimateSchema<C extends z.ZodTypeAny>(claim: C) {
  return z.object({
    /** Hands-on work by the developer. */
    handsOn: z.object({ range: TimeRangeSchema, basis: z.string().describe("How this estimate was reached, one line.") }),
    /** Every wait described for this stage, one part each. The headline is built from these by code. */
    waitParts: z.array(waitPartSchema(claim)),
    /** Legacy field, kept so saved guides still load. New runs leave it out and use waitParts. */
    providerStatedWait: z.object({ range: TimeRangeSchema, claim }).optional(),
    /** Legacy field, kept so saved guides still load. New runs leave it out and use waitParts. */
    developerReportedWait: z.object({ range: TimeRangeSchema, claim }).optional(),
  });
}

export const STAGES = ["build", "beta", "launch"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Who does a step.
 * - agent: an AI agent can do it alone.
 * - agent_drafts: an agent prepares it, a person submits.
 * - you: a person must do it (sign in, accept terms, pay, record a video).
 * - provider: waiting on the provider.
 * - customer_admin: each customer's admin must act.
 */
export const STEP_OWNERS = ["agent", "agent_drafts", "you", "provider", "customer_admin"] as const;
/** The owners the writer may use. agent and agent_drafts stay only in older guides. */
export const WRITER_STEP_OWNERS = ["you", "provider", "customer_admin"] as const;
export type StepOwner = (typeof STEP_OWNERS)[number];

/**
 * One moment the developer cares about (ready to test, ready to launch): the hands-on work to get there and the
 * wait on the provider. wait null means no wait; a wait with min and max null means a wait of unknown length.
 */
const milestoneSchema = z.object({
  work: TimeRangeSchema.describe("Total hands-on work of the developer and their agent to reach this moment, from the start."),
  wait: TimeRangeSchema.nullable().describe("The provider's wait on the way, from a quoted source. null: no wait. min and max null: a wait with no figure."),
  text: z.string().describe("The moment in a few words, e.g. 'About 1 hour, no approval' or '1 to 2 days of work, then several weeks of review'."),
  short: z
    .string()
    .nullable()
    .default(null)
    .describe("Total time to this moment in at most 20 characters, in the source's own terms: '30 to 60 min', 'Up to 6 weeks', 'Several weeks', 'Unknown'."),
  /** When the time depends on the developer's case: each case with its own total. The first is the case `short` is for. */
  cases: z
    .array(
      z.object({
        when: z.string().describe("The case, starting with 'if you', under 90 characters: 'if you share the app without a Marketplace listing'."),
        time: z.string().describe("Total time to this moment in that case, at most 30 characters, same rules as short."),
      }),
    )
    .default([]),
});
export type Milestone = z.infer<typeof milestoneSchema>;

/** How hard one part of the setup is, as the agent judges it. Shown as a coloured tag. */
export const DIFFICULTY_LEVELS = ["easy", "medium", "hard", "very_hard"] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const SCOPE_SENSITIVITY = ["normal", "sensitive", "restricted", "unknown"] as const;
/** Kinds of developer help channel a provider offers, shown as a small label next to each contact. */
export const CONTACT_KINDS = ["Review team", "Q and A forum", "Community chat", "Bug report", "Support form or email", "Paid support", "Status page", "Other"] as const;

function bodyShape<C extends z.ZodTypeAny>(claim: C) {
  return {
    provider: z.object({
      name: z.string(),
      website: z.string().nullable(),
      developerDocsUrl: z.string().nullable().describe("Main developer docs page for OAuth apps."),
      developerConsoleUrl: z.string().nullable().describe("Exact URL where a developer creates the OAuth app."),
    }),
    summary: z.string().describe("One plain sentence on what setting up this provider is like, for listings and exports."),
    overview: z
      .object({
        howItWorks: z.string().describe("One sentence: who controls access at this provider and how a developer gets in."),
        surprises: z.string().describe("One sentence: what usually surprises developers here."),
        decideFirst: z.string().describe("One sentence: what to decide before starting, and why."),
      })
      .nullable()
      .default(null),
    oauth: z.object({
      supported: AnswerSchema.describe("Does the provider let third-party apps use OAuth to access user data?"),
      notes: z.string().describe("Which OAuth flavour (OAuth 2.0, PKCE, refresh tokens, token lifetime). Plain text."),
      claim,
      endpointClaims: z
        .array(claim)
        .describe("One claim per check_endpoint request you made, stating what it showed, with endpointUrl set."),
    }),
    facts: factsSchema(claim),
    stages: z
      .array(
        z.object({
          stage: z.enum(STAGES),
          whoCanConnect: z.string(),
          entryRequirements: z.array(z.string()).describe("What is needed to enter this stage."),
          claims: z.array(claim),
        }),
      )
      .describe("Exactly three entries in order: build (your own account), beta (limited outside users), launch (public)."),
    time: z.object({
      ownAccount: timeEstimateSchema(claim).describe("Time until the developer's own account can connect."),
      outsideUsers: timeEstimateSchema(claim).describe("Time until real outside users can connect."),
    }),
    steps: z.array(
      z.object({
        title: z.string(),
        stage: z.enum(STAGES),
        /** The writer may use only WRITER_STEP_OWNERS (see writerSchema in lib/agent/research.ts). */
        owner: z.enum(STEP_OWNERS),
        /** Older guides: one free paragraph. Newer guides leave it empty and use clicks, why and finishedWhen. */
        details: z.string().default("").describe("Leave as an empty string. The step's instructions go in clicks."),
        /**
         * Newer guides: the step as numbered single actions, one action each, in the inline markup of lib/guide/inline.ts
         * (**UI name**, `example`, [text](url)). paste holds a value the developer must paste somewhere (a redirect URL,
         * a full scope URL, an endpoint or code): the page shows it as a code block with a copy icon. Empty in older guides.
         */
        clicks: z
          .array(
            z.object({
              text: z.string(),
              paste: z.string().nullable().default(null),
            }),
          )
          .default([])
          .describe(
            "Numbered single actions, one each, e.g. 'Click **Create App**.'. Exact button, menu and field names in **bold**. A page to visit as [text](url). An example value as `example`. paste: the exact value to paste in this action, complete and working (full URL, full scope URL, code), else null.",
          ),
        /** Optional: one plain sentence on why, only when the clicks do not already say it. */
        why: z.string().nullable().default(null).describe("One plain sentence on why, only when the clicks do not say it. Else null."),
        /** What the developer sees when the step is done. Shown after "Finished when:". */
        finishedWhen: z
          .string()
          .nullable()
          .default(null)
          .describe("What the developer sees when this step is done, completing 'Finished when: ...', e.g. 'the app's **Basic Information** page opens.'"),
        /**
         * The step's role, set by the writer (Aryan, 12 December 2026: code no longer guesses roles from step titles).
         * Code uses it to find the account step and the create-the-app step (lib/guide/walkthrough.ts) and the Composio
         * auth config step (lib/guide/session-code.ts). Older guides get it once on load (upgradeGuide in store.ts).
         */
        role: z.enum(STEP_ROLES).nullable().default(null).describe("The step's role, as the instructions say. Null for every other step."),
        /**
         * Set only by code, never by the agent: this step shows Composio's session code for this toolkit slug,
         * generated from the template in lib/guide/session-code.ts. Missing in older guides.
         */
        sessionCode: z.object({ toolkit: z.string() }).nullable().optional(),
        url: z.string().nullable(),
        /** Older guides only: what an AI agent can do for this step. The writer no longer writes it. */
        agentNote: z.string().nullable().optional(),
        commonMistake: z.string().nullable(),
        actions: z
          /** who: older guides only. Since 11 December 2026 the writer no longer says who does each action. */
          .array(z.object({ who: z.enum(["agent", "human", "provider", "customer_admin"]).optional(), text: z.string() }))
          .default([])
          .describe("What happens in this step, one entry per action."),
        condition: z
          .string()
          .nullable()
          .default(null)
          .describe("Only when this step applies just in some cases, e.g. 'Only if you list on the Marketplace'. Null when it always applies."),
        costText: z
          .string()
          .nullable()
          .default(null)
          .describe("Only when this step makes the developer pay: the price in a few words, e.g. '$35 a month' or 'Paid, price unknown'. Null otherwise."),
        timeText: z
          .string()
          .nullable()
          .default(null)
          .describe("This step's time as shown in the overview table, in a few words. Keep nuance, e.g. '2 to 3 days for branding, then several weeks for scopes'."),
        time: TimeRangeSchema.nullable()
          .default(null)
          .describe(
            "How long this one step takes. For a person or agent step: your estimate of the hands-on time. For a provider wait step: the wait range from a quoted source, or null if no source gives a figure. Null if you cannot estimate.",
          ),
        images: z
          .array(
            z.object({
              url: z.string().describe("An image URL exactly as it appears in read_page output inside [Image: ... | URL]."),
              caption: z.string().describe("One plain sentence saying what the screenshot shows."),
              pageUrl: z.string().nullable().default(null).describe("Leave null. Code fills in the page the image came from."),
            }),
          )
          .default([])
          .describe("Screenshots from the provider's docs that show the screen of this step. Only images you saw in read_page output. Empty if none fits."),
        draft: z
          .object({ label: z.string(), text: z.string() })
          .nullable()
          .describe("Ready-to-paste text, for example a scope justification or a demo video outline."),
        claims: z.array(claim),
      }),
    ),
    timeNotes: z
      .string()
      .nullable()
      .default(null)
      .describe("Markdown for the Time section: what the provider officially says, conditions, dated developer reports, links to sources."),
    costNotes: z
      .string()
      .nullable()
      .default(null)
      .describe("Markdown for the Cost section: what is paid, to whom, when, conditions, links to price pages."),
    /** Older guides only: the "Other ways to connect" section as Markdown. Since 12 December 2026 new runs leave it null and write alternateMethods. */
    otherWays: z
      .string()
      .nullable()
      .default(null)
      .describe("Markdown, only when the provider offers other ways for an app to reach user data: what each is, access, approval, Composio support, links."),
    /**
     * The "Alternate methods" section (12 December 2026): every route to the provider's users' data other than
     * registering the app in its website, one entry per method. Marks in description point into the method's own
     * claims, as in a step. id is set by code (lib/guide/alternate-methods.ts). This is what the docs say; what our
     * walkthrough agent found by trying each method is kept apart, in walkthrough.methodResults. Missing in older guides.
     */
    alternateMethods: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          description: z.string(),
          where: z.string(),
          /** Facts the writer chose to add from the docs, each with its own label and type (lib/guide/extras.ts). */
          extras: z.array(ExtraSchema).default([]),
          claims: z.array(claim),
          /**
           * How long until the method works with the developer's own account, and what it costs, each a simple value
           * with its claim (Aryan, 13 December 2026). Null when no source gives one; missing in older guides.
           */
          readyToTest: z.object({ range: TimeRangeSchema, claim }).nullable().optional(),
          cost: z.object({ value: z.string(), claim }).nullable().optional(),
          /**
           * Whether the method is OAuth, and whose data it reaches (Aryan, 14 December 2026): the chip beside the
           * method's name. Missing in guides written before it.
           */
          access: MethodAccessSchema.nullable().optional(),
        }),
      )
      .optional(),
    beforeYouStart: z
      .array(z.string())
      .default([])
      .describe("What the developer must have ready before step 1, one short item each, e.g. 'A privacy policy on your own domain'. No times."),
    cost: z
      .object({
        test: z.string().describe("Cost to be ready to test, a few words, e.g. 'Free'."),
        launch: z.string().describe("Cost to launch, a few words, e.g. 'Free' or 'About $500 to $1,000 a year'."),
        items: z.array(
          z.object({
            label: z.string(),
            moment: z.enum(["test", "launch"]),
            min: z.number().nullable().describe("Lowest amount; null if no figure was found."),
            max: z.number().nullable(),
            currency: z.string().describe("ISO code, e.g. USD."),
            period: z.enum(["once", "month", "year"]),
            tiers: z
              .array(z.object({ upTo: z.number().nullable(), amount: z.number() }))
              .nullable()
              .describe("Only when the price depends on usage: one entry per plan, upTo null for the last."),
            tierUnit: z.string().nullable().describe("What the tiers count, e.g. 'connected organisations'."),
            sourceUrl: z.string().nullable(),
            condition: z.string().nullable().default(null).describe("Only when this cost applies just in some cases. Null otherwise."),
          }),
        ),
        /** When the cost depends on the developer's case: each case with what they pay. The first of a moment is the case its short text is for. */
        cases: z
          .array(
            z.object({
              moment: z.enum(["test", "launch"]),
              when: z.string().describe("The case, starting with 'if', under 90 characters, e.g. 'if your app only sends email'."),
              price: z.string().describe("Everything a developer in that case pays, at most 30 characters, e.g. 'Free' or 'From $675 a year'."),
            }),
          )
          .default([]),
      })
      .nullable()
      .default(null),
    timing: z
      .object({
        test: milestoneSchema.describe("Ready to test: the developer's own account plus a small group of real people."),
        launch: milestoneSchema.describe("Ready to launch: anyone can connect."),
      })
      .nullable()
      .default(null),
    overallDifficulty: z
      .object({
        level: z.enum(DIFFICULTY_LEVELS),
        reason: z.string().describe("One plain sentence on why, naming the real reason. No times."),
      })
      .nullable()
      .default(null),
    difficultyLines: z
      .array(
        z.object({
          goal: z.string().describe("What the developer wants at this point, e.g. 'To start', 'To test with others', 'To launch'."),
          level: z.enum(DIFFICULTY_LEVELS),
          reason: z.string().describe("One plain sentence on why. No times."),
        }),
      )
      .default([])
      .describe("Two to four lines, in the order a developer meets them."),
    parts: z
      .array(
        z.object({
          stage: z.enum(STAGES),
          heading: z.string().describe("The goal of this part, e.g. 'Let up to 500 people connect'. No brackets."),
          time: z.string().describe("Only the total time, at most six words, e.g. '30 to 60 minutes'."),
        }),
      )
      .default([])
      .describe("One entry per stage that has steps, in order. The overview table groups the steps under these."),
    /**
     * The claims behind the text outside steps and blockers. A mark [[1]] in that text points to the first entry.
     * Marks in a step or blocker point into its own claims. See lib/guide/references.ts. Empty in older guides.
     */
    textClaims: z
      .array(claim)
      .default([])
      .describe("Required. The claims that the [[n]] marks in overview, overallDifficulty.reason, timeNotes, costNotes, otherWays and beforeYouStart point to. [[1]] is the first entry."),
    blockers: z.array(
      z.object({
        whatYouSee: z.string(),
        why: z.string(),
        fix: z.string(),
        workaround: z.string().nullable(),
        claims: z.array(claim),
      }),
    ),
    scopes: z.array(
      z.object({
        name: z.string(),
        purpose: z.string(),
        sensitivity: z.enum(SCOPE_SENSITIVITY),
        effectOnReview: z.string().nullable(),
        claim,
      }),
    ),
    couldNotVerify: z
      .array(z.object({ question: z.string(), whoToAsk: z.string(), whereToLook: z.string() }))
      .describe("Everything this guide could not confirm, with who to ask or where to look."),
    /**
     * Who to contact at the provider when the developer is stuck, shown under "Who to contact when you are stuck".
     * Optional in the stored guide: missing in guides made before contacts were collected, and the page then says so;
     * an empty list means none was found. Composio's own contacts are fixed in lib/guide/composio-contacts.ts.
     */
    contacts: z
      .array(
        z.object({
          kind: z.enum(CONTACT_KINDS),
          name: z.string().describe("The channel's name as the provider writes it, used as the link text."),
          url: z.string().describe("The channel's own address: the forum, the form, an email as mailto:, the status page."),
          useFor: z.string().describe("Which problem to bring there, in one short sentence."),
          claim,
        }),
      )
      .optional(),
  };
}

// ---------------------------------------------------------------------------
// What the research agent returns
// ---------------------------------------------------------------------------

/** The agent's explicit answer to "does this provider exist and could you research it?". */
export const ProviderFoundSchema = z.object({
  found: z
    .boolean()
    .describe("True if you found the provider's real developer documentation or product. False if no such provider or product could be found."),
  reason: z.string().describe("One plain line saying why."),
  /**
   * Only when found is false: real products with a similar name the person may have meant, most likely first.
   * Optional and additive: older records and found providers have none, and the page then shows no "Did you mean" row.
   */
  similar: z
    .array(z.object({ name: z.string(), website: z.string().nullable(), why: z.string() }))
    .max(3)
    .optional(),
});
export type ProviderFound = z.infer<typeof ProviderFoundSchema>;

/**
 * The guide as the stored format holds it before evidence labels: one shared textClaims list for the text outside
 * steps and blockers. Code builds it from the agent's answer with sectionClaimsToTextClaims (lib/guide/references.ts).
 */
export const WrittenGuideSchema = z.object({ ...bodyShape(ClaimInputSchema), providerFound: ProviderFoundSchema });
export type WrittenGuide = z.infer<typeof WrittenGuideSchema>;

/**
 * What the agent answers. Unlike the stored format, every text section carries its own claims next to its text, as
 * steps and blockers do: a mark [[1]] in a section points to the first of that section's claims. Steps come last, so
 * every short section and its claims are written before the longest part of the answer (when the claims of all text
 * came after the steps, the writer sometimes left them empty).
 */
function agentShape() {
  const { textClaims: _shared, steps, overview, overallDifficulty, timeNotes, costNotes, otherWays: _older, alternateMethods: _stored, beforeYouStart, ...b } = bodyShape(ClaimInputSchema);
  // Where the marks go and what they count in is said once, in the "# Sourcing" section of lib/agent/prompt.ts.
  const claims = z.array(ClaimInputSchema);
  const notes = (field: typeof timeNotes) => z.object({ text: z.string().describe(field.description ?? ""), claims });
  return {
    providerFound: ProviderFoundSchema,
    provider: b.provider,
    summary: b.summary,
    overview: overview.removeDefault().unwrap().extend({ claims }).nullable().default(null),
    oauth: b.oauth,
    facts: b.facts,
    stages: b.stages,
    time: b.time,
    overallDifficulty: overallDifficulty.removeDefault().unwrap().extend({ claims }).nullable().default(null),
    difficultyLines: b.difficultyLines,
    timing: b.timing,
    timeNotes: notes(timeNotes),
    cost: b.cost,
    costNotes: notes(costNotes),
    alternateMethods: z
      .array(
        z.object({
          name: z.string(),
          description: z.string(),
          where: z.string(),
          extras: z.array(ExtraSchema).default([]),
          claims,
          readyToTest: z.object({ range: TimeRangeSchema, claim: ClaimInputSchema }).nullable().default(null).describe("As the alternateMethods rule says."),
          cost: z.object({ value: z.string(), claim: ClaimInputSchema }).nullable().default(null).describe("As the alternateMethods rule says."),
          access: z
            .object({
              kind: z.string().describe('The first label: whether the method is OAuth. Use one of these: "OAuth", "Not OAuth" or "Partner programme". If none of them fits, write your own label that says how the method gives access, never the method\'s name. Keep it under 20 characters.'),
              reach: z
                .string()
                .describe(
                  'The second label: whose data the developer\'s app can use through this method. Use one of these: "Your users sign in", "Each user pastes a key", "Your account only", "Servers that add your bot", "One channel only", "Not for your own app" or "Apply first". If none of them fits, write your own. Keep it under 30 characters.',
                ),
            })
            .nullable()
            .default(null)
            .describe("A chip beside the method's name with two labels. Use the labels that access.kind and access.reach list whenever one fits. A label you write yourself is in plain words, starts with a capital letter and has no full stop. The method's description states the fact behind each label."),
        }),
      )
      .default([])
      .describe("As the alternateMethods rule says."),
    beforeYouStart: z.object({ items: z.array(z.string()).describe(beforeYouStart.description ?? ""), claims }),
    parts: b.parts,
    blockers: b.blockers,
    scopes: b.scopes,
    couldNotVerify: b.couldNotVerify,
    contacts: b.contacts.unwrap(),
    steps,
  };
}

export const AgentGuideSchema = z.object(agentShape());
export type AgentGuide = z.infer<typeof AgentGuideSchema>;

// ---------------------------------------------------------------------------
// Computed parts
// ---------------------------------------------------------------------------

/** Tiers, named by what blocks the first real customer. Ordered from easiest. */
export const TIERS = ["Self-serve", "Capped until review", "Review required", "Gated"] as const;
export type Tier = (typeof TIERS)[number];
export const NOT_ENOUGH_EVIDENCE = "Not enough evidence to rate" as const;

export const DifficultySchema = z.object({
  /** The headline rating. */
  rating: z.union([z.enum(TIERS), z.literal(NOT_ENOUGH_EVIDENCE)]),
  /** Tier supported by quote-confirmed facts only. */
  confirmedTier: z.enum(TIERS),
  /** Set when unconfirmed "yes" answers or unknowns could push the tier higher: "could be up to <tier>". */
  couldBeUpTo: z.enum(TIERS).nullable(),
  /** One plain sentence for the page. */
  headline: z.string(),
  /** Unknown facts that could raise the tier above the confirmed tier. Three or more means no rating. */
  unknownCount: z.number(),
  /** Customer admins must approve: not a tier, but shown next to it. Null if unknown. */
  needsCustomerAdmin: z.boolean().nullable(),
  breakdown: z.array(
    z.object({
      fact: z.string(),
      question: z.string(),
      answer: AnswerSchema,
      label: EvidenceLabelSchema,
      /** Tier this fact pushes toward when it holds, or null if it does not affect the tier. */
      raisesTo: z.enum(TIERS).nullable(),
      /** True if this fact raised the confirmed tier. */
      counted: z.boolean(),
      explanation: z.string(),
    }),
  ),
});
export type Difficulty = z.infer<typeof DifficultySchema>;

/** Code-side answer to "Do you need your own OAuth app for this provider?" from Composio's public pages. */
export const ComposioAnswerSchema = z.object({
  managedOAuth: AnswerSchema,
  toolkitUrl: z.string().nullable(),
  /** Plain answer for the page. */
  answer: z.string(),
  /** Why you would still want your own app (only when managed is yes). */
  reasonsForOwnApp: z.array(z.string()),
  claim: ClaimSchema,
  /** The redirect URI from Composio's toolkit page for this provider. Missing in old files. */
  redirectUri: z.string().nullable().optional(),
  /**
   * Other Composio toolkits for the same provider (for example an MCP toolkit): every toolkit that matched, except
   * the one at toolkitUrl. Missing in old files; `auth` is missing in files written before 13 December 2026.
   */
  relatedToolkits: z.array(z.object({ name: z.string(), url: z.string(), sharedApp: z.boolean(), auth: z.array(z.string()).optional() })).optional(),
  /**
   * How Composio connects the provider, decided by code from Composio's list of all toolkits (lib/agent/composio.ts).
   * Missing in files written before 13 December 2026; lib/guide/composio-support.ts works it out for those.
   */
  support: z.enum(COMPOSIO_SUPPORT_KINDS).optional(),
  /** The toolkit the answer names, with its login types as Composio writes them (for example OAUTH2, DCR_OAUTH, API_KEY). */
  toolkit: z
    .object({ name: z.string(), slug: z.string(), url: z.string(), auth: z.array(z.string()), sharedApp: z.boolean() })
    .nullable()
    .optional(),
});
export type ComposioAnswer = z.infer<typeof ComposioAnswerSchema>;

export const PageReadSchema = z.object({
  url: z.string(),
  finalUrl: z.string().nullable(),
  status: z.number().nullable(),
  /** Characters of readable text. */
  chars: z.number(),
  /** False when no readable text came back (script-rendered, blocked, empty, error). */
  checkable: z.boolean(),
  note: z.string().nullable(),
  /** "agent" if the agent read it, "verifier" if code fetched it afterwards to check a quote. */
  readBy: z.enum(["agent", "verifier", "composio_check"]),
  /** How the text was obtained. Absent in guides made before the reader had fallbacks. */
  method: z.enum(["html", "hidden_text", "markdown", "forum_data", "browser", "none"]).optional(),
});
export type PageRead = z.infer<typeof PageReadSchema>;

export const GUIDE_STATUSES = ["complete", "incomplete", "no_oauth", "oauth_unknown"] as const;
export type GuideStatus = (typeof GUIDE_STATUSES)[number];

/**
 * What the run produced. Only "guide" belongs in the library and in library-wide counts.
 * provider_not_found: no such provider could be found. no_oauth: the provider has no OAuth for third-party apps.
 * incomplete: the research stopped early. Files saved before this field existed count as "guide".
 */
export const GUIDE_OUTCOMES = ["guide", "provider_not_found", "no_oauth", "incomplete"] as const;
export type GuideOutcome = (typeof GUIDE_OUTCOMES)[number];

// ---------------------------------------------------------------------------
// The stored guide
// ---------------------------------------------------------------------------

export const GuideSchema = z.object({
  schemaVersion: z.literal(1),
  slug: z.string(),
  /** What the person typed, exactly. */
  input: z.string(),
  /**
   * complete: the agent finished. incomplete: stopped by budget, turns or time; parts may be empty.
   * no_oauth: the provider offers no OAuth for third-party apps; the guide says so, and gives the steps for its best
   * alternate method when it has one. oauth_unknown: no page from the provider says how third-party apps get access,
   * so there are no steps; the page says so plainly (Aryan, 13 December 2026). Use hasNoOauthSteps() for both.
   */
  status: z.enum(GUIDE_STATUSES),
  /** Plain reason when status is incomplete. */
  incompleteReason: z.string().nullable(),
  /** Kind of result. Missing in old files, which count as "guide". Use outcomeOf(). */
  outcome: z.enum(GUIDE_OUTCOMES).optional(),
  /** The agent's explicit signal that the provider exists. Missing in old files, which fall back to a heuristic. */
  providerFound: ProviderFoundSchema.optional(),
  /** Facts whose yes or no answer was set to unknown because the final claim no longer supports it: fact key to short reason. */
  answerDowngrades: z.record(z.string(), z.string()).optional(),
  /** Facts whose yes or no answer is kept but rests only on unverified or absence-based evidence: fact key to short reason. Shown as probably yes or no. */
  answerWeak: z.record(z.string(), z.string()).optional(),
  generatedAt: z.string(),
  runId: z.string(),
  ...bodyShape(ClaimSchema),
  /** Problems code found when checking the agent's own numbers against each other, in plain words. */
  timingFlags: z.array(z.string()).optional(),
  /** The provider's own icon, saved by code from its website. Missing in old files and when none was found. */
  logo: z.object({ file: z.string(), sourceUrl: z.string() }).nullable().optional(),
  /** Code-side answer from Composio's public pages. */
  composio: ComposioAnswerSchema,
  difficulty: DifficultySchema,
  verification: z.object({
    totalClaims: z.number(),
    byLabel: z.record(EvidenceLabelSchema, z.number()),
    /** Count of claims whose cited page had no readable text. */
    pageNotCheckable: z.number(),
    /** Checker pass summary. */
    checker: z.object({
      model: z.string().nullable(),
      sampled: z.number(),
      supported: z.number(),
      partlySupported: z.number(),
      notSupported: z.number(),
      /** Claims whose own source states the opposite. Missing in older guides. */
      contradicted: z.number().optional(),
      error: z.string().nullable(),
    }),
  }),
  /** Claim ids the checker found not supported. Shown as warnings, never removed. */
  flaggedClaimIds: z.array(z.string()),
  /**
   * Claims taken out of the guide because a page the run read states the opposite, each with that page's passage, where
   * it stood, and the line of the guide it stood behind as first written. Shown on the evidence page. Missing in older guides.
   */
  removedClaims: z
    .array(z.object({ claim: ClaimSchema, where: z.string(), line: z.string().nullable() }))
    .optional(),
  endpointChecks: z.array(EndpointCheckSchema),
  /** Can an app be created without signing in? Missing only in guides that this check was never run on. */
  registration: RegistrationCheckSchema.nullable().optional(),
  /** What the developer console shows to a visitor who is not signed in. Missing only in guides that this check was never run on. */
  consoleLook: ConsoleLookSchema.nullable().optional(),
  /** What our walkthrough agent saw when it tried this guide with no account. Missing when it was never run. Screenshots are in data/walkthroughs/<slug>/. */
  walkthrough: WalkthroughSchema.optional(),
  /** Older guides only: ways to API access, built and sorted by code (lib/guide/routes.ts). New runs write alternateMethods instead. */
  routes: z.array(RouteSchema).optional(),
  /** Problems code found when it attached its own results to the alternate methods, in plain words. Missing when there were none. */
  alternateMethodProblems: z.array(z.string()).optional(),
  /**
   * What the searchers looked for, per question: the searches and pages code matched to a real search or read in the
   * run, and the searcher's note. Saved only when the searchers found nothing and code wrote the page (no writer).
   */
  searched: z
    .array(z.object({ question: z.string(), status: z.string(), tried: z.array(z.string()), note: z.string() }))
    .optional(),
  pagesRead: z.array(PageReadSchema),
  run: z.object({
    model: z.string(),
    costUsd: z.number().nullable(),
    durationMs: z.number(),
    turns: z.number().nullable(),
    stopReason: z.string(),
  }),
});
export type Guide = z.infer<typeof GuideSchema>;
export type GuideFact = Guide["facts"][FactKey];
export type GuideStep = Guide["steps"][number];
export type GuideBlocker = Guide["blockers"][number];
export type GuideScope = Guide["scopes"][number];
export type GuideStage = Guide["stages"][number];
export type GuideTimeEstimate = Guide["time"]["ownAccount"];
export type WaitPart = GuideTimeEstimate["waitParts"][number];

/** Short entry for the library list. */
export type GuideSummary = {
  slug: string;
  name: string;
  status: GuideStatus;
  outcome: GuideOutcome;
  rating: Difficulty["rating"];
  couldBeUpTo: Tier | null;
  generatedAt: string;
  totalClaims: number;
  quoteConfirmed: number;
};

// ---------------------------------------------------------------------------
// Runs and progress events
// ---------------------------------------------------------------------------

/**
 * Kinds of progress event.
 * - status: a phase starts or ends ("Checking the input", "Research started").
 * - early_answer: first useful answer, sent within seconds (see EarlyAnswerData).
 * - search / read / endpoint: an agent tool call.
 * - verify: quote checks and checker pass.
 * - warning: something went wrong but the run continues.
 * - done: final event of a successful run (data: DoneData).
 * - error: final event of a failed run.
 * - agent: one searcher started or finished (data: AgentEventData). Added 2026-12-10; older runs have none.
 * - draft: the writer finished, or started, one section or step of its answer (data: DraftEventData). Added 2026-12-10.
 * - logo: the provider's logo was saved and can be shown (data: LogoEventData). Added 2026-12-10.
 * - walkthrough: the walkthrough agent finished one tool call, or finished (data: WalkthroughEventData in
 *   lib/guide/walkthrough.ts). Only in runs with GUIDE_WALKTHROUGH=on. Added 2026-12-11.
 */
export const EVENT_KINDS = [
  "status",
  "early_answer",
  "search",
  "read",
  "endpoint",
  "verify",
  "warning",
  "done",
  "error",
  "agent",
  "draft",
  "logo",
  "walkthrough",
  /** The "app" searcher's first answer on whether the provider has OAuth, before the writer decides. */
  "oauth_verdict",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export type EarlyAnswerData = {
  providerName: string;
  /** From Composio's toolkit page, checked by code. */
  composioManagedOAuth: Answer;
  composioToolkitUrl: string | null;
  /** How Composio connects the provider, and the toolkit the answer names. Missing in runs before 13 December 2026. */
  composioSupport?: ComposioSupport;
  composioToolkit?: { name: string; url: string; auth?: string[] } | null;
  /** Best known console URL at this point; `consoleUrlChecked` says whether code reached it. */
  developerConsoleUrl: string | null;
  consoleUrlChecked: boolean;
  /** The first check's guess at the official developer docs, kept only when it loaded as a web page. Missing before 14 December 2026. */
  developerDocsUrl?: string | null;
};

export type DoneData = { slug: string; status: GuideStatus; outcome?: GuideOutcome; costUsd: number | null; durationMs: number };

export type RunEvent = {
  /** 1, 2, 3 ... within a run. */
  seq: number;
  /** ISO date-time. */
  at: string;
  /** Milliseconds since the run started. */
  elapsedMs: number;
  kind: EventKind;
  /** Plain human-readable line, for example "Reading: https://...". */
  message: string;
  url?: string;
  data?: Record<string, unknown>;
  /**
   * The agent that produced the event: a searcher's group name (for example "app" or "reports"), "writer" or
   * "checker". Missing on events from code outside an agent, and on every event of runs before 2026-12-10.
   */
  agent?: string;
};

/** data of an "agent" event. Counts are of this searcher's own events. */
export type AgentEventData = {
  agent: string;
  state: "started" | "finished";
  durationMs?: number;
  searches?: number;
  pages?: number;
  stopReason?: string;
};

/**
 * data of a "draft" event, read by code from the writer's answer while it streams.
 * key: the top-level field of the answer (for example "overview", "timeNotes", "steps").
 * For a step, step is its number (1, 2, ...) and title its title. phase "restart" means the writer began its answer
 * again (after a send-back), so earlier draft events no longer describe the answer.
 */
/** value: on "done", the finished step, or the finished field when the run page shows it early (lib/agent/draft-stream.ts TEXT_KEYS). */
export type DraftEventData = { phase: "start" | "done" | "restart"; key?: string; step?: number; title?: string; value?: unknown };

/** data of a "logo" event. url is served by this app. early: fetched from the triage website at the start. */
export type LogoEventData = { url: string; sourceUrl: string; early: boolean };

export type RunStatus = "running" | "done" | "error";

export type RunRecord = {
  runId: string;
  slug: string;
  input: string;
  providerName: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  events: RunEvent[];
  error: string | null;
  /** Which login paid for the run: "ANTHROPIC_API_KEY" (the API credit) or "none" (a claude.ai login). */
  apiKeySource?: string | null;
  /** Estimated cost of every query of the run, failed ones included. An estimate from the SDK price table, not the bill. */
  estimatedCostUsd?: number | null;
  /** What each query used, the pre-run check first. Kept current on every save. Older runs have none. */
  usage?: RunUsage;
};
