/**
 * Shared Claude Agent SDK helpers.
 * Locally it runs on the Claude login; on the server on the API key. Queries go through trackedQuery (see query.ts).
 */
import type { HookCallback, Options, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AuthSourceError, BudgetExceededError, type Part } from "../spend/meter";
import type { UsageStage } from "../spend/usage";
import { trackedQuery, type QueryFn } from "./query";

/**
 * Options that isolate every query from the user's own Claude Code setup.
 * Without these, personal MCP connectors, skills and settings load, and cost per run
 * rose from about $0.01 to about $2 in the spike.
 */
export const ISOLATION: Partial<Options> = {
  settingSources: [],
  strictMcpConfig: true,
  skills: [],
  persistSession: false,
  permissionMode: "dontAsk",
};

/** JSON schema for structured output from a zod schema. */
export function jsonSchemaFor(schema: z.ZodTypeAny): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

/** Plain message for a result that did not succeed. */
export function resultProblem(r: SDKResultMessage): string | null {
  switch (r.subtype) {
    case "success":
      return null;
    case "error_max_turns":
      return "The agent used all of its allowed steps before finishing.";
    case "error_max_budget_usd":
      return "The agent reached its spending limit before finishing.";
    case "error_max_structured_output_retries":
      return "The agent could not produce an answer in the required format.";
    case "error_during_execution":
      return "The agent stopped because of an error while running.";
    default:
      return `The agent stopped unexpectedly (${(r as { subtype: string }).subtype}).`;
  }
}

/** searches: the web searches the query made, in order (empty without webSearches). */
export type OneShotResult<T> = { data: T | null; problem: string | null; costUsd: number; searches: string[] };

/**
 * The options that let a small query search the web at most `limit` times. Every other tool stays off. Searches past
 * the limit are refused with a message, so the model answers with what it found.
 */
export function searchOnly(limit: number, queries: string[] = []): Partial<Options> {
  let used = 0;
  const hook: HookCallback = async (input) => {
    const { tool_name: tn, tool_input: args } = input as { tool_name?: string; tool_input?: { query?: unknown } };
    if (tn !== "WebSearch") return {};
    if (typeof args?.query === "string") queries.push(args.query);
    used++;
    if (used <= limit) return {};
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse" as const,
        permissionDecision: "deny" as const,
        permissionDecisionReason: `No more searches: the limit is ${limit}. Answer with what you found.`,
      },
    };
  };
  return {
    tools: ["WebSearch"],
    allowedTools: ["WebSearch"],
    disallowedTools: ["WebFetch", "Bash", "Read", "Write", "Edit", "Glob", "Grep", "Task", "Agent"],
    // Each search takes a turn and its result another; the answer takes the last ones.
    maxTurns: 4 + 2 * limit,
    hooks: { PreToolUse: [{ hooks: [hook] }] },
  };
}

/**
 * Run a small query that returns structured output validated with zod. It has no tools, unless webSearches is set:
 * then it may search the web that many times.
 */
export async function oneShot<T>(
  schema: z.ZodType<T>,
  prompt: string,
  systemPrompt: string,
  /** step and stage name the query in the run's usage (see trackedQuery). */
  opts: { model: string; maxBudgetUsd: number; timeoutMs: number; step: string; stage?: UsageStage; part?: Part; share?: number; webSearches?: number },
  /** Only tests pass this, to stand in for the SDK. */
  run?: QueryFn,
): Promise<OneShotResult<T>> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs);
  let result: SDKResultMessage | null = null;
  const searches: string[] = [];
  try {
    for await (const m of trackedQuery({
      part: opts.part ?? "other",
      step: opts.step,
      stage: opts.stage,
      share: opts.share,
      prompt,
      options: {
        ...ISOLATION,
        model: opts.model,
        tools: [],
        allowedTools: [],
        mcpServers: {},
        maxTurns: 4,
        maxBudgetUsd: opts.maxBudgetUsd,
        systemPrompt,
        outputFormat: { type: "json_schema", schema: jsonSchemaFor(schema) },
        abortController: abort,
        ...(opts.webSearches ? searchOnly(opts.webSearches, searches) : {}),
      },
    }, run)) {
      if (m.type === "result") result = m;
    }
  } catch (e) {
    // The run stops on these two: they are not a failed check.
    if (e instanceof BudgetExceededError || e instanceof AuthSourceError) throw e;
    return { data: null, problem: abort.signal.aborted ? "Timed out." : String(e), costUsd: 0, searches };
  } finally {
    clearTimeout(timer);
  }
  if (!result) return { data: null, problem: "No result came back.", costUsd: 0, searches };
  const problem = resultProblem(result);
  if (problem) return { data: null, problem, costUsd: result.total_cost_usd ?? 0, searches };
  const parsed = schema.safeParse((result as { structured_output?: unknown }).structured_output);
  if (!parsed.success) return { data: null, problem: "The answer did not match the expected format.", costUsd: result.total_cost_usd, searches };
  return { data: parsed.data, problem: null, costUsd: result.total_cost_usd, searches };
}
