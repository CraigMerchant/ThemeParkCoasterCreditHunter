// The tool loop for any model on OpenRouter, over the OpenAI-compatible chat
// completions API. It does what the Anthropic SDK's tool runner does for
// Claude: call the model, run the tools it asks for, send back the results,
// and repeat until it answers without asking for a tool. The same limits
// apply. The cost of each call comes from OpenRouter's own usage accounting.
import type OpenAI from "openai";
import { openrouter } from "../../lib/openrouter.ts";
import { LIMITS, type LimitName } from "../limits.ts";
import { traceModelCall, tracingEnabled } from "../../lib/tracing.ts";
import {
  emptyUsage,
  type ProviderRequest,
  type ProviderResult,
  type Tool,
} from "../types.ts";

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type ToolCall = { id: string; name: string; arguments: string };

// OpenRouter adds these to the OpenAI shapes.
type OpenRouterUsage = OpenAI.CompletionUsage & { cost?: number };
type ReasoningDelta = { reasoning?: string | null };

/** Our tools in the OpenAI "function" format. */
export function toOpenAiTools(
  tools: Tool[],
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  return tools.map((tool) => {
    const { name, description, input_schema } = tool as Tool & {
      description?: string;
      input_schema: Record<string, unknown>;
    };
    return {
      type: "function",
      function: { name, description, parameters: input_schema },
    };
  });
}

interface Reply {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  refusal: string | null;
  usage: OpenRouterUsage | null;
  model: string;
}

async function callModel(
  body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
  { signal, onEvent }: Pick<ProviderRequest, "signal" | "onEvent">,
): Promise<Reply> {
  const client = openrouter();
  if (!onEvent) {
    const res = await client.chat.completions.create(body, { signal });
    const choice = res.choices[0];
    return {
      content: choice?.message.content ?? "",
      toolCalls: (choice?.message.tool_calls ?? []).flatMap((c) =>
        c.type === "function"
          ? [
              {
                id: c.id,
                name: c.function.name,
                arguments: c.function.arguments,
              },
            ]
          : [],
      ),
      finishReason: choice?.finish_reason ?? null,
      refusal: choice?.message.refusal ?? null,
      usage: (res.usage as OpenRouterUsage) ?? null,
      model: res.model,
    };
  }

  const stream = await client.chat.completions.create(
    { ...body, stream: true, stream_options: { include_usage: true } },
    { signal },
  );
  const reply: Reply = {
    content: "",
    toolCalls: [],
    finishReason: null,
    refusal: null,
    usage: null,
    model: body.model,
  };
  for await (const chunk of stream) {
    if (chunk.model) reply.model = chunk.model;
    if (chunk.usage) reply.usage = chunk.usage as OpenRouterUsage;
    const choice = chunk.choices[0];
    if (!choice) continue;
    const delta = choice.delta as typeof choice.delta & ReasoningDelta;
    if (delta.reasoning) onEvent("thinking", { delta: delta.reasoning });
    if (delta.content) {
      reply.content += delta.content;
      onEvent("text", { delta: delta.content });
    }
    if (delta.refusal) reply.refusal = (reply.refusal ?? "") + delta.refusal;
    // Tool calls arrive in pieces: the id and name first, then the arguments.
    for (const part of delta.tool_calls ?? []) {
      let call = reply.toolCalls[part.index];
      if (!call) {
        call = { id: part.id ?? "", name: "", arguments: "" };
        reply.toolCalls[part.index] = call;
      }
      if (part.id) call.id = part.id;
      if (part.function?.name) {
        call.name += part.function.name;
        onEvent("tool_call", { name: call.name });
      }
      if (part.function?.arguments) call.arguments += part.function.arguments;
    }
    if (choice.finish_reason) reply.finishReason = choice.finish_reason;
  }
  reply.toolCalls = reply.toolCalls.filter(Boolean);
  return reply;
}

/** Runs one tool call. Errors go back to the model as text so it can retry. */
async function runToolCall(tools: Tool[], call: ToolCall): Promise<string> {
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) return `Error: there is no tool called ${call.name}`;
  try {
    let args: unknown;
    try {
      args = call.arguments ? JSON.parse(call.arguments) : {};
    } catch {
      args = call.arguments; // invalid JSON: let parse() reject it below
    }
    const result = await tool.run(tool.parse(args));
    return typeof result === "string" ? result : JSON.stringify(result);
  } catch (err) {
    return `Error: ${(err as Error).message}`;
  }
}

export async function runOpenRouter({
  model,
  system,
  userContent,
  tools,
  signal,
  onEvent,
  onUsage,
}: ProviderRequest): Promise<ProviderResult> {
  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: userContent.join("\n\n") },
  ];
  const openAiTools = toOpenAiTools(tools);
  const usage = emptyUsage();
  let reply: Reply | null = null;
  let stoppedBy: LimitName | null = null;

  for (;;) {
    const started = Date.now();
    const sent = tracingEnabled() ? structuredClone(messages) : null;
    reply = await callModel(
      {
        model,
        messages,
        tools: openAiTools,
        max_tokens: 16000,
        // Ask OpenRouter to include what the call cost.
        ...({ usage: { include: true } } as object),
      },
      { signal, onEvent },
    );

    const u = reply.usage;
    usage.apiCalls += 1;
    usage.inputTokens += u?.prompt_tokens ?? 0;
    usage.outputTokens += u?.completion_tokens ?? 0;
    usage.cacheReadTokens += u?.prompt_tokens_details?.cached_tokens ?? 0;
    const callCost = typeof u?.cost === "number" ? u.cost : null;
    usage.estCostUsd =
      callCost == null || usage.estCostUsd == null
        ? null
        : usage.estCostUsd + callCost;
    onUsage({ ...usage }, reply.model);
    await traceModelCall({
      provider: "openrouter",
      model: reply.model,
      startTime: started,
      inputs: { messages: sent },
      outputs: {
        content: reply.content,
        tool_calls: reply.toolCalls,
        finish_reason: reply.finishReason,
      },
      usage: {
        input: u?.prompt_tokens ?? 0,
        output: u?.completion_tokens ?? 0,
        cacheRead: u?.prompt_tokens_details?.cached_tokens ?? 0,
      },
      costUsd: callCost,
    });

    if (reply.toolCalls.length === 0) break;

    // Same limits as on Claude, and never stop on the call that saves the plan.
    const savingPlan = reply.toolCalls.some((c) => c.name === "save_itinerary");
    if (
      !savingPlan &&
      usage.estCostUsd != null &&
      usage.estCostUsd >= LIMITS.maxCostUsd
    ) {
      stoppedBy = "cost";
      break;
    }
    if (usage.apiCalls >= LIMITS.maxIterations) {
      stoppedBy = "iterations";
      break;
    }

    messages.push({
      role: "assistant",
      content: reply.content || null,
      tool_calls: reply.toolCalls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.arguments },
      })),
    });
    // Tools run one at a time, in the order the model asked, like on Claude.
    for (const call of reply.toolCalls) {
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: await runToolCall(tools, call),
      });
    }
    signal.throwIfAborted();
  }

  return {
    usage,
    answer: reply.content.trim(),
    stopReason: reply.finishReason,
    refusal: reply.refusal,
    model: reply.model,
    stoppedBy,
  };
}
