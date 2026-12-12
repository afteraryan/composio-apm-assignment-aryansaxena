/**
 * What each query of a run used: its step, when it ran, and for every model the SDK reports, the tokens and the cost.
 * The SDK's final ("result") message carries this per model in `modelUsage`; we keep all of it, not only the total.
 *
 * Shared by the server (which records it on the run record) and the run page's "Time and cost of this run" pop-up.
 * All dollar figures are estimates: the Agent SDK computes them from its list-price table. They are not the bill.
 */

/** The groups the pop-up shows, in this order. */
export type UsageStage = "before" | "research" | "writing" | "checking" | "walkthrough";
export const STAGE_ORDER: UsageStage[] = ["before", "research", "writing", "checking", "walkthrough"];
export const STAGE_LABEL: Record<UsageStage, string> = {
  before: "Before the run",
  research: "Research",
  writing: "Writing",
  checking: "Checking",
  walkthrough: "Walkthrough",
};

export type ModelUsage = {
  /** The SDK's model id, e.g. "claude-sonnet-5-5". */
  model: string;
  /** Input tokens not read from or written to the prompt cache. */
  inputTokens: number;
  outputTokens: number;
  /** Input read from the prompt cache. */
  cacheReadTokens: number;
  /** Input written to the prompt cache. */
  cacheWriteTokens: number;
  webSearches: number;
  costUsd: number;
};

export type QueryUsage = {
  /**
   * The step's plain name as the pop-up shows it, e.g. "Verifying the app", "Searcher: app", "Writer",
   * "Second check", "Answer check", "Text check", "Proof search", "Repair of claims", "Walkthrough agent".
   * Batches of one step that run side by side share the name; the pop-up adds them up.
   */
  step: string;
  stage: UsageStage;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  /** The total the SDK reported for this query (the sum of its models' costs). */
  costUsd: number;
  /** False when the query ended without a result message and was charged at its budget: then `models` is empty. */
  measured: boolean;
  models: ModelUsage[];
};

export type RunUsage = {
  version: 1;
  /** Every query of the run in the order they ended, the pre-run check ("before") included. */
  queries: QueryUsage[];
};
