import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import type { LimitName } from "./limits.ts";

/** Progress events streamed to the app: thinking, text, tool_call, tool_start, tool_end. */
export type OnEvent = (event: string, data: Record<string, unknown>) => void;

/** Token and cost totals across every model call in one plan. */
export interface PlanUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  apiCalls: number;
  /** Estimated US dollars, or null when the model's price is unknown. */
  estCostUsd: number | null;
}

export type Tool = BetaRunnableTool<any>;

/** What the planner hands a provider's tool loop. */
export interface ProviderRequest {
  model: string;
  system: string;
  /** The user turn: the date facts, then the request itself. */
  userContent: string[];
  tools: Tool[];
  signal: AbortSignal;
  /** When set, the loop streams and reports text, thinking and tool calls. */
  onEvent?: OnEvent;
  /** Called with the running totals after each model call. */
  onUsage: (usage: PlanUsage, model: string) => void;
}

/** What a provider's tool loop reports back when it stops. */
export interface ProviderResult {
  usage: PlanUsage;
  /** The model's last text reply. */
  answer: string;
  stopReason: string | null;
  refusal: unknown;
  /** The model that actually answered (it can differ, e.g. after a fallback). */
  model: string;
  stoppedBy: LimitName | null;
}

export const emptyUsage = (): PlanUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  apiCalls: 0,
  estCostUsd: 0,
});
