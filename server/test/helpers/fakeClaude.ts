// A tiny stand-in for the Claude API. Tests queue up responses; requests are
// recorded so tests can check what was sent. Nothing reaches Anthropic.
import http from "node:http";
import type { AddressInfo } from "node:net";

export function createFakeClaude() {
  const queue = [];
  const requests = [];
  let counter = 0;

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const json = body ? JSON.parse(body) : {};
      requests.push({ url: req.url, headers: req.headers, body: json });
      const next = queue.shift();
      if (!next) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            type: "error",
            error: { type: "api_error", message: "fake: no response queued" },
          }),
        );
        return;
      }
      await next(req, res, json, ++counter);
    });
  });

  return {
    requests,
    queue,
    async start(port = 0) {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => resolve());
      });
      server.unref(); // don't keep the test process alive
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    stop: () => new Promise((resolve) => server.close(resolve)),
    reset() {
      queue.length = 0;
      requests.length = 0;
    },
    /** Queue any number of responses. */
    push(...handlers) {
      queue.push(...handlers);
    },
  };
}

const usage = (output = 10) => ({
  input_tokens: 100,
  output_tokens: output,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
});

/** A non-streaming reply whose text is `text` (used by the topic guard's structured output). */
export function jsonReply(
  text,
  { stopReason = "end_turn", status = 200 } = {},
) {
  return (req, res, body, n) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: `msg_${n}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text }],
        stop_reason: stopReason,
        stop_sequence: null,
        usage: usage(),
      }),
    );
  };
}

/** The guard's verdict as a structured-output reply. */
export const verdict = (
  onTopic,
  reason = "ok",
  tripDays = null,
  month = null,
  year = null,
) => jsonReply(JSON.stringify({ onTopic, reason, tripDays, month, year }));

/** An API error reply, e.g. errorReply(401, 'authentication_error'). */
export function errorReply(status, type, message = "fake error") {
  return (req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type, message } }));
  };
}

/**
 * A streamed reply. blocks: [{ thinking }, { text }, { tool: name, input }].
 * Options: stopReason (defaults to tool_use when a tool block is present),
 * delayMs before replying, usage overrides.
 */
export function streamReply(
  blocks,
  {
    stopReason,
    delayMs = 0,
    outputTokens = 20,
    inputTokens = 100,
  }: {
    stopReason?: string;
    delayMs?: number;
    outputTokens?: number;
    inputTokens?: number;
  } = {},
) {
  return async (req, res, body, n) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    res.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (type, data) =>
      res.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
      );
    ev("message_start", {
      message: {
        id: `msg_${n}`,
        type: "message",
        role: "assistant",
        content: [],
        model: body.model,
        stop_reason: null,
        stop_sequence: null,
        usage: { ...usage(0), input_tokens: inputTokens },
      },
    });
    blocks.forEach((b, index) => {
      if (b.thinking !== undefined) {
        ev("content_block_start", {
          index,
          content_block: { type: "thinking", thinking: "", signature: "" },
        });
        ev("content_block_delta", {
          index,
          delta: { type: "thinking_delta", thinking: b.thinking },
        });
        ev("content_block_delta", {
          index,
          delta: { type: "signature_delta", signature: "sig" },
        });
      } else if (b.text !== undefined) {
        ev("content_block_start", {
          index,
          content_block: { type: "text", text: "" },
        });
        ev("content_block_delta", {
          index,
          delta: { type: "text_delta", text: b.text },
        });
      } else if (b.tool) {
        ev("content_block_start", {
          index,
          content_block: {
            type: "tool_use",
            id: `toolu_${n}_${index}`,
            name: b.tool,
            input: {},
          },
        });
        ev("content_block_delta", {
          index,
          delta: {
            type: "input_json_delta",
            partial_json: JSON.stringify(b.input ?? {}),
          },
        });
      }
      ev("content_block_stop", { index });
    });
    const stop =
      stopReason ?? (blocks.some((b) => b.tool) ? "tool_use" : "end_turn");
    ev("message_delta", {
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: outputTokens },
    });
    ev("message_stop", {});
    res.end();
  };
}

/** A non-streaming reply with tool_use / text blocks (for the non-streaming planner). */
export function messageReply(
  blocks,
  {
    stopReason,
    inputTokens = 100,
    outputTokens = 20,
  }: { stopReason?: string; inputTokens?: number; outputTokens?: number } = {},
) {
  return (req, res, body, n) => {
    const content = blocks.map((b, i) =>
      b.tool
        ? {
            type: "tool_use",
            id: `toolu_${n}_${i}`,
            name: b.tool,
            input: b.input ?? {},
          }
        : { type: "text", text: b.text },
    );
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: `msg_${n}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content,
        stop_reason:
          stopReason ?? (blocks.some((b) => b.tool) ? "tool_use" : "end_turn"),
        stop_sequence: null,
        usage: {
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      }),
    );
  };
}
