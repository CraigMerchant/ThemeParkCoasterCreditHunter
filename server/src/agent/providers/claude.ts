// The tool loop on Anthropic's API, using the SDK's tool runner, which calls
// the tools Claude asks for and loops until Claude is done.
import type Anthropic from "@anthropic-ai/sdk";
import {
  anthropic,
  CLAUDE_EFFORT,
  PROMPT_CACHE,
  supportsServerFallbacks,
} from "../../lib/anthropic.ts";
import { LIMITS, estimateCostUsd, type LimitName } from "../limits.ts";
import { traceModelCall, tracingEnabled } from "../../lib/tracing.ts";
import {
  emptyUsage,
  type ProviderRequest,
  type ProviderResult,
} from "../types.ts";

type Message = Anthropic.Beta.BetaMessage;

export async function runClaude({
  model,
  system,
  userContent,
  tools,
  signal,
  onEvent,
  onUsage,
}: ProviderRequest): Promise<ProviderResult> {
  const streaming = typeof onEvent === "function";
  const params = {
    model,
    max_tokens: 16000,
    // With caching on, the breakpoint on the system prompt caches tools + system
    // (tools render first), and the top-level cache_control caches each turn of
    // the conversation as the tool loop grows it.
    system: PROMPT_CACHE
      ? [
          {
            type: "text" as const,
            text: system,
            cache_control: { type: "ephemeral" as const },
          },
        ]
      : system,
    ...(PROMPT_CACHE && { cache_control: { type: "ephemeral" } }),
    // Summarized thinking gives the user something to read while Claude works.
    thinking: { type: "adaptive", display: "summarized" },
    // task_budget tells Claude how many tokens it has for the whole plan, so it
    // paces itself and wraps up instead of exploring forever.
    output_config: {
      effort: CLAUDE_EFFORT,
      task_budget: { type: "tokens", total: LIMITS.taskBudgetTokens },
    },
    // server-side-fallback: if the model declines on a safety classifier, the API
    // retries on a fallback model.
    // Only for models that have them (not Haiku 5.5).
    betas: [
      ...(supportsServerFallbacks(model)
        ? ["server-side-fallback-2026-07-01"]
        : []),
      "task-budgets-2026-03-13",
    ],
    ...(supportsServerFallbacks(model) && { fallbacks: "default" }),
    max_iterations: LIMITS.maxIterations,
    stream: streaming,
    tools,
    // Today's date goes in the user turn, not the system prompt, so the cached
    // tools + system prefix stays identical from day to day.
    messages: [
      {
        role: "user" as const,
        content: userContent.map((text) => ({ type: "text" as const, text })),
      },
    ],
  };

  // Each loop iteration is a separate API call, so add up usage across them.
  const usage = emptyUsage();
  let message: Message | undefined;
  let stoppedBy: LimitName | null = null;
  // The SDK's types don't know every beta field above (task budgets,
  // fallbacks), so the params go in untyped.
  const runner = anthropic.beta.messages.toolRunner(params as any, { signal });
  let stepStarted = Date.now();
  for await (const step of runner) {
    // What this call was sent, for the trace (only copied when tracing).
    const sent = tracingEnabled()
      ? structuredClone(runner.params.messages)
      : null;
    if (streaming) {
      const stream = step as any;
      stream.on("thinking", (delta: string) => onEvent("thinking", { delta }));
      stream.on("text", (delta: string) => onEvent("text", { delta }));
      stream.on("streamEvent", (event: any) => {
        if (
          event.type === "content_block_start" &&
          event.content_block.type === "tool_use"
        ) {
          onEvent("tool_call", { name: event.content_block.name });
        }
      });
      message = (await stream.finalMessage()) as Message;
    } else {
      message = step as Message;
    }
    const callUsage = {
      inputTokens: message.usage.input_tokens ?? 0,
      outputTokens: message.usage.output_tokens ?? 0,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    };
    usage.apiCalls += 1;
    usage.inputTokens += callUsage.inputTokens;
    usage.outputTokens += callUsage.outputTokens;
    usage.cacheReadTokens += callUsage.cacheReadTokens;
    usage.cacheWriteTokens += callUsage.cacheWriteTokens;
    const callCost = estimateCostUsd(message.model, callUsage);
    usage.estCostUsd =
      callCost == null || usage.estCostUsd == null
        ? null
        : usage.estCostUsd + callCost;
    onUsage({ ...usage }, message.model);
    await traceModelCall({
      provider: "anthropic",
      model: message.model,
      startTime: stepStarted,
      inputs: { system, messages: sent },
      outputs: { content: message.content, stop_reason: message.stop_reason },
      usage: {
        input: callUsage.inputTokens,
        output: callUsage.outputTokens,
        cacheRead: callUsage.cacheReadTokens,
        cacheWrite: callUsage.cacheWriteTokens,
      },
      costUsd: callCost,
    });
    stepStarted = Date.now();

    // Never stop on the call that saves the plan, or the finished work is lost.
    const savingPlan = message.content.some(
      (b) => b.type === "tool_use" && b.name === "save_itinerary",
    );
    if (
      !savingPlan &&
      usage.estCostUsd != null &&
      usage.estCostUsd >= LIMITS.maxCostUsd &&
      message.stop_reason === "tool_use"
    ) {
      stoppedBy = "cost";
      break; // leaving the loop stops the runner before the next Claude call
    }
    if (
      usage.apiCalls >= LIMITS.maxIterations &&
      message.stop_reason === "tool_use"
    ) {
      stoppedBy = "iterations";
    }
  }

  const answer = (message?.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();

  return {
    usage,
    answer,
    stopReason: message?.stop_reason ?? null,
    refusal:
      message?.stop_reason === "refusal"
        ? ((message as any).stop_details ?? null)
        : null,
    model: message?.model ?? model,
    stoppedBy,
  };
}
