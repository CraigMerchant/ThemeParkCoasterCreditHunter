// Replies for a fake OpenRouter (OpenAI chat completions) server. The server
// itself is the same tiny queue server as the fake Claude.
import type { IncomingMessage, ServerResponse } from "node:http";

type Block = {
  text?: string;
  reasoning?: string;
  tool?: string;
  input?: unknown;
  rawArgs?: string;
};
type Options = {
  promptTokens?: number;
  completionTokens?: number;
  cost?: number;
  model?: string;
};

const usage = ({
  promptTokens = 100,
  completionTokens = 20,
  cost = 0.001,
}: Options) => ({
  prompt_tokens: promptTokens,
  completion_tokens: completionTokens,
  total_tokens: promptTokens + completionTokens,
  prompt_tokens_details: { cached_tokens: 0 },
  cost,
});

const toolCalls = (blocks: Block[], n: number) =>
  blocks
    .filter((b) => b.tool)
    .map((b, i) => ({
      id: `call_${n}_${i}`,
      type: "function",
      function: {
        name: b.tool,
        arguments: b.rawArgs ?? JSON.stringify(b.input ?? {}),
      },
    }));

/** A non-streamed chat completion. blocks: [{ text }, { tool, input }]. */
export function chatReply(blocks: Block[], options: Options = {}) {
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    body: any,
    n: number,
  ) => {
    const calls = toolCalls(blocks, n);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: `gen_${n}`,
        object: "chat.completion",
        created: 0,
        model: options.model ?? body.model,
        choices: [
          {
            index: 0,
            finish_reason: calls.length ? "tool_calls" : "stop",
            message: {
              role: "assistant",
              content:
                blocks
                  .filter((b) => b.text)
                  .map((b) => b.text)
                  .join("") || null,
              refusal: null,
              ...(calls.length && { tool_calls: calls }),
            },
          },
        ],
        usage: usage(options),
      }),
    );
  };
}

/** A streamed chat completion, with tool arguments split across chunks. */
export function chatStream(blocks: Block[], options: Options = {}) {
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    body: any,
    n: number,
  ) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const model = options.model ?? body.model;
    const chunk = (delta: object, finish: string | null = null, extra = {}) =>
      res.write(
        `data: ${JSON.stringify({
          id: `gen_${n}`,
          object: "chat.completion.chunk",
          created: 0,
          model,
          choices: [{ index: 0, delta, finish_reason: finish }],
          ...extra,
        })}\n\n`,
      );
    for (const b of blocks.filter((b) => b.reasoning))
      chunk({ role: "assistant", reasoning: b.reasoning });
    for (const b of blocks.filter((b) => b.text)) {
      const text = b.text!;
      chunk({ content: text.slice(0, 3) });
      chunk({ content: text.slice(3) });
    }
    const calls = toolCalls(blocks, n);
    calls.forEach((c, index) => {
      const args = c.function.arguments;
      chunk({
        tool_calls: [
          {
            index,
            id: c.id,
            type: "function",
            function: { name: c.function.name, arguments: "" },
          },
        ],
      });
      const mid = Math.floor(args.length / 2);
      chunk({
        tool_calls: [{ index, function: { arguments: args.slice(0, mid) } }],
      });
      chunk({
        tool_calls: [{ index, function: { arguments: args.slice(mid) } }],
      });
    });
    chunk({}, calls.length ? "tool_calls" : "stop");
    res.write(
      `data: ${JSON.stringify({ id: `gen_${n}`, object: "chat.completion.chunk", created: 0, model, choices: [], usage: usage(options) })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  };
}
