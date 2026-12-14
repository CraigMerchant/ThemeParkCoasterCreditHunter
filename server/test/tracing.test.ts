// Its own file: tracing is switched on when the app's modules load.
import assert from "node:assert/strict";
process.env.LANGSMITH_TRACING_TEST = "true";
process.env.LANGSMITH_API_KEY = "test-langsmith-key";
process.env.LANGSMITH_PROJECT = "credit-hunter-test";

import http from "node:http";
import { gunzipSync } from "node:zlib";

// A fake LangSmith API that keeps everything posted to it.
const received: string[] = [];
const langsmith = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = Buffer.concat(chunks);
    if (req.headers["content-encoding"] === "gzip") body = gunzipSync(body);
    if (req.method === "POST" || req.method === "PATCH")
      received.push(body.toString("utf8"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.url?.startsWith("/info") ? "{}" : "{}");
  });
});
await new Promise<void>((r) => langsmith.listen(0, "127.0.0.1", r));
langsmith.unref();
const port = (langsmith.address() as { port: number }).port;
process.env.LANGSMITH_ENDPOINT = `http://127.0.0.1:${port}`;

const { fakeClaude, fakeOpenRouter } = await import("./helpers/env.ts");
const { describe, it, after, beforeEach, afterEach } =
  await import("node:test");
const { streamReply } = await import("./helpers/fakeClaude.ts");
const { chatReply } = await import("./helpers/fakeOpenRouter.ts");
const { validPlan } = await import("./helpers/fixtures.ts");
const { planTrip } = await import("../src/agent/tripPlanner.ts");
const { tracingEnabled } = await import("../src/lib/tracing.ts");
const db = await import("./helpers/db.ts");

let ids: Awaited<ReturnType<typeof db.seed>>;
beforeEach(async () => {
  fakeClaude.reset();
  fakeOpenRouter.reset();
  received.length = 0;
  await db.beginTestTransaction();
  ids = await db.seed();
});
afterEach(db.rollbackTestTransaction);
after(db.closePool);

// Runs are sent in the background; wait until the posts contain every name.
async function waitForRuns(names: string[], timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const all = received.join("\n");
    const missing = names.filter((n) => !all.includes(`"${n}"`));
    if (missing.length === 0) return all;
    if (Date.now() > deadline)
      throw new Error(`No trace runs named ${missing.join(", ")}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("LangSmith tracing", () => {
  it("reads LANGSMITH_TRACING", () => {
    assert.equal(tracingEnabled({ LANGSMITH_TRACING: "true" }), true);
    assert.equal(tracingEnabled({ LANGCHAIN_TRACING_V2: "true" }), true);
    assert.equal(tracingEnabled({}), false);
  });

  it("traces a Claude plan: the plan, each model call and each tool", async () => {
    fakeClaude.push(
      streamReply([{ tool: "get_ride_log", input: { coastersOnly: true } }]),
      streamReply([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      streamReply([{ text: "Here is your plan." }]),
    );
    const result = await planTrip("Trace this trip", {
      userId: db.USER_ID,
      onEvent: () => {},
      requestId: "req-trace-1",
    });
    assert.equal(
      result.itinerary?.days.length,
      1,
      "tracing doesn't change the plan",
    );
    const posted = await waitForRuns([
      "plan_trip",
      "anthropic.messages",
      "get_ride_log",
      "save_itinerary",
    ]);
    assert.match(posted, /Trace this trip/);
    assert.match(posted, /req-trace-1/);
    assert.match(posted, /usage_metadata/);
    assert.doesNotMatch(posted, new RegExp(db.USER_ID), "no user ids");
  });

  it("traces an OpenRouter plan the same way", async () => {
    fakeOpenRouter.push(
      chatReply([{ tool: "get_ride_log", input: {} }]),
      chatReply([{ text: "Nothing to plan." }]),
    );
    await planTrip("Trace an OpenRouter trip", {
      userId: db.USER_ID,
      model: "openai/gpt-test",
    });
    const posted = await waitForRuns([
      "plan_trip",
      "openrouter.chat",
      "get_ride_log",
    ]);
    assert.match(posted, /openai\/gpt-test/);
  });
});
