// Optional LangSmith tracing (https://smith.langchain.com). With
// LANGSMITH_TRACING=true and LANGSMITH_API_KEY set, every plan becomes one
// trace: the plan_trip run, the topic check, each model call (with its
// messages, reply and token usage) and each tool call (with its input and
// result). LANGSMITH_PROJECT picks the project. Off by default, and when off
// nothing here does anything.
//
// It uses the langsmith SDK directly rather than LangChain: the planner keeps
// its own tool loops, and these helpers record what they do.
import { traceable } from "langsmith/traceable";
import { getCurrentRunTree } from "langsmith/singletons/traceable";
import { logger } from "./logger.ts";

export const tracingEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  /^(1|true)$/i.test(env.LANGSMITH_TRACING ?? env.LANGCHAIN_TRACING_V2 ?? "");

type RunType = "chain" | "tool" | "llm";

/** Wraps fn so each call is a run in the current trace (or starts a trace). */
export function trace<F extends (...args: any[]) => any>(
  fn: F,
  config: {
    name: string;
    run_type: RunType;
    processInputs?: (inputs: Record<string, any>) => Record<string, any>;
    processOutputs?: (outputs: Record<string, any>) => Record<string, any>;
  },
): F {
  if (!tracingEnabled()) return fn;
  return traceable(fn, config) as unknown as F;
}

/**
 * Records one finished model call as an "llm" run under the current run.
 * Tracing must never break a plan, so any failure here is only logged.
 */
export async function traceModelCall(call: {
  provider: "anthropic" | "openrouter";
  model: string;
  startTime: number;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  usage: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  costUsd?: number | null;
}) {
  if (!tracingEnabled()) return;
  try {
    const parent = getCurrentRunTree(true);
    if (!parent) return;
    const run = parent.createChild({
      name:
        call.provider === "anthropic"
          ? "anthropic.messages"
          : "openrouter.chat",
      run_type: "llm",
      inputs: call.inputs,
      start_time: call.startTime,
      extra: {
        metadata: {
          ls_provider: call.provider,
          ls_model_name: call.model,
          ls_model_type: "chat",
        },
      },
    });
    await run.end({
      ...call.outputs,
      usage_metadata: {
        input_tokens: call.usage.input,
        output_tokens: call.usage.output,
        total_tokens: call.usage.input + call.usage.output,
        input_token_details: {
          cache_read: call.usage.cacheRead ?? 0,
          cache_creation: call.usage.cacheWrite ?? 0,
        },
        ...(call.costUsd != null && { total_cost: call.costUsd }),
      },
    });
    await run.postRun();
  } catch (err) {
    logger.warn({ err }, "couldn't record a model call in LangSmith");
  }
}
