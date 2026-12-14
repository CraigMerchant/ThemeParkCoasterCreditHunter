// Its own file so it can turn logging on and capture the lines.
import assert from "node:assert/strict";
process.env.LOG_LEVEL_TEST = "info";
const { fakeClaude } = await import("./helpers/env.ts");
const { describe, it, before, after, beforeEach, afterEach } =
  await import("node:test");
const { verdict, messageReply } = await import("./helpers/fakeClaude.ts");
const { validPlan } = await import("./helpers/fixtures.ts");
const { startApp, readEvents } = await import("./helpers/server.ts");
const { beginTestTransaction, rollbackTestTransaction, closePool, seed } =
  await import("./helpers/db.ts");
const { useQueryClient } = await import("../src/lib/db.ts");
const { logSink } = await import("../src/lib/logger.ts");
const { requestId } = await import("../src/lib/requestLogging.ts");

const QUERY = "A day trip from Amsterdam next June, no kiddie coasters.";
const UUID = /^[0-9a-f-]{36}$/;

let api;
let ids;
let lines;
before(async () => {
  api = await startApp();
});
after(async () => {
  await api.stop();
  await closePool();
});
beforeEach(async () => {
  fakeClaude.reset();
  lines = [];
  logSink.write = (line) => lines.push(JSON.parse(line));
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);

const logged = (event) => lines.find((l) => l.event === event);

describe("request ids", () => {
  it("keeps a safe incoming X-Request-Id and makes one otherwise", () => {
    assert.equal(
      requestId({ headers: { "x-request-id": "abc-123" } }),
      "abc-123",
    );
    assert.match(requestId({ headers: {} }), UUID);
    assert.match(
      requestId({ headers: { "x-request-id": "bad id\n{json}" } }),
      UUID,
    );
    assert.match(
      requestId({ headers: { "x-request-id": "a".repeat(65) } }),
      UUID,
    );
  });

  it("sends the id back and logs the request with it", async () => {
    fakeClaude.push(verdict(false, "Off topic."));
    const res = await fetch(`${api.base}/api/trips/plan`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Request-Id": "trace-me-1",
      },
      body: JSON.stringify({ query: "Write me a cover letter please" }),
    });
    assert.equal(res.status, 422);
    assert.equal(res.headers.get("x-request-id"), "trace-me-1");
    const done = lines.find((l) => l.msg === "request completed");
    assert.equal(done.requestId, "trace-me-1");
    assert.equal(done.res.statusCode, 422);
    assert.equal(done.level, 40, "4xx logs as a warning");
    assert.equal(logged("topic_check").requestId, "trace-me-1");
    assert.equal(logged("topic_check").onTopic, false);
  });
});

describe("/health", () => {
  it("reports the database and the day's spend", async () => {
    const res = await fetch(`${api.base}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.status, "ok");
    assert.equal(body.checks.database, "ok");
    assert.equal(typeof body.dailySpend.spentUsd, "number");
    assert.ok(!lines.some((l) => l.msg === "request completed"), "not logged");
  });

  it("answers 503 when the database is down", async () => {
    useQueryClient({
      query: async () => {
        throw new Error("connection refused");
      },
    });
    try {
      const res = await fetch(`${api.base}/health`);
      assert.equal(res.status, 503);
      const body = (await res.json()) as any;
      assert.equal(body.status, "degraded");
      assert.equal(body.checks.database, "error");
      assert.ok(lines.some((l) => l.msg === "health check failed"));
    } finally {
      await rollbackTestTransaction();
      await beginTestTransaction();
    }
  });
});

describe("plan logs", () => {
  it("logs one summary line per plan, with cost, tokens and credits", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      messageReply([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      messageReply([{ text: "All set." }]),
    );
    const res = await api.post("/api/trips/plan", { query: QUERY });
    assert.equal(res.status, 200);
    const line = logged("plan_finished");
    assert.ok(line, "plan_finished logged");
    assert.equal(line.requestId, res.headers.get("x-request-id"));
    assert.equal(line.apiCalls, 2);
    assert.ok(line.outputTokens > 0);
    assert.equal(typeof line.estCostUsd, "number");
    assert.equal(typeof line.durationMs, "number");
    assert.equal(line.days, 1);
    assert.equal(line.model, "claude-sonnet-5-5");
  });

  it("logs a plan stopped by a limit as a warning, once", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      messageReply([{ tool: "get_ride_log", input: {} }], {
        inputTokens: 300_000,
      }),
    );
    const res = await api.post("/api/trips/plan", { query: QUERY });
    assert.equal(res.status, 422);
    const line = logged("plan_failed");
    assert.equal(line.code, "plan_limit_cost");
    assert.equal(line.level, 40);
    assert.ok(line.estCostUsd > 0.5);
    assert.ok(!lines.some((l) => l.msg === "request failed"), "not twice");
  });

  it("logs a failed streamed plan with its error", async () => {
    fakeClaude.push(verdict(true, "A park trip.", 1));
    // No planner reply queued: the fake answers with an error.
    const res = await api.post("/api/trips/plan/stream", { query: QUERY });
    assert.equal((await readEvents(res)).at(-1).event, "error");
    const line = logged("plan_failed");
    assert.equal(line.level, 50);
    assert.ok(line.err);
  });
});
