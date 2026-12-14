import { fakeClaude } from "./helpers/env.ts";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  verdict,
  streamReply,
  messageReply,
  errorReply,
} from "./helpers/fakeClaude.ts";
import { validPlan } from "./helpers/fixtures.ts";
import { startApp, readEvents } from "./helpers/server.ts";
import { resolveTripWindow, todayIso } from "../src/lib/dates.ts";
import {
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
} from "./helpers/db.ts";

let api;
let ids;

before(async () => {
  api = await startApp();
});
after(async () => {
  await api.stop();
  await closePool();
});
beforeEach(async () => {
  fakeClaude.reset();
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);

const QUERY = "A day trip from Amsterdam next June, no kiddie coasters.";

describe("basics", () => {
  it("GET /health", async () => {
    const res = await fetch(`${api.base}/health`);
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as any).status, "ok");
  });

  it("unknown routes return JSON 404", async () => {
    const res = await fetch(`${api.base}/nope`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: "Not found" });
  });
});

for (const path of ["/api/trips/plan", "/api/trips/plan/stream"]) {
  describe(`guardrails on ${path}`, () => {
    it("rejects a missing or too-short query without calling Claude", async () => {
      for (const body of [{}, { query: "hi" }]) {
        const res = await api.post(path, body);
        assert.equal(res.status, 400);
        assert.equal(((await res.json()) as any).code, "invalid_request");
      }
      assert.equal(fakeClaude.requests.length, 0);
    });

    it("rejects a query over 1000 characters", async () => {
      const res = await api.post(path, { query: "a".repeat(1001) });
      assert.equal(res.status, 400);
      assert.match(((await res.json()) as any).error, /under 1000 characters/);
    });

    it("rejects a bad userId", async () => {
      const res = await api.post(path, { query: QUERY, userId: "not-a-uuid" });
      assert.equal(res.status, 400);
    });

    it("rejects off-topic requests with the guard’s message and never runs the planner", async () => {
      fakeClaude.push(
        verdict(false, "Credit Hunter only plans theme park trips."),
      );
      const res = await api.post(path, {
        query: "Write me a cover letter for a job",
      });
      assert.equal(res.status, 422);
      assert.deepEqual(await res.json(), {
        error: "Credit Hunter only plans theme park trips.",
        code: "off_topic",
      });
      assert.equal(fakeClaude.requests.length, 1);
    });

    it("rejects trips longer than the maximum", async () => {
      fakeClaude.push(verdict(true, "A park trip.", 365));
      const res = await api.post(path, {
        query: "Plan my year-long coaster trip around the world",
      });
      assert.equal(res.status, 422);
      const body = (await res.json()) as any;
      assert.equal(body.code, "trip_too_long");
      assert.match(body.error, /up to 14 days/);
    });

    it("fails closed when the guard is unavailable", async () => {
      fakeClaude.push(errorReply(500, "api_error"));
      // The SDK retries 5xx twice, so queue enough failures.
      fakeClaude.push(
        errorReply(500, "api_error"),
        errorReply(500, "api_error"),
      );
      const res = await api.post(path, { query: QUERY });
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as any).code, "guard_unavailable");
      assert.ok(
        fakeClaude.requests.every((r) => r.body.model === "claude-haiku-5-5"),
        "planner never ran",
      );
    });
  });
}

describe("POST /api/trips/plan", () => {
  it("returns the plan", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      messageReply([{ tool: "get_ride_log", input: {} }]),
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
    const body = (await res.json()) as any;
    assert.equal(body.answer, "All set.");
    assert.equal(body.itinerary.days.length, 1);
    assert.equal(body.usage.apiCalls, 3);
    assert.equal(body.promptCache, true);
  });

  it("resolves a bare month to its next occurrence and gives Claude the window", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 4, 5, null),
      messageReply([{ text: "Planned." }]),
    );
    await api.post("/api/trips/plan", {
      query: "I've got 4 days in May, flying into Amsterdam.",
    });
    const dateBlock = fakeClaude.requests[1].body.messages[0].content[0].text;
    const expected = resolveTripWindow({ month: 5 });
    assert.ok(
      dateBlock.includes(
        `Trip window: May ${expected.year}, ${expected.start} to ${expected.end}`,
      ),
      dateBlock,
    );
    assert.ok(expected.start >= todayIso(), "the window is never in the past");
  });

  it("hides Claude error details", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      errorReply(401, "authentication_error", "secret detail"),
    );
    const res = await api.post("/api/trips/plan", { query: QUERY });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), {
      error: "Claude API key is missing or invalid",
      code: "claude_auth",
    });
  });
});

describe("POST /api/trips/plan/stream", () => {
  it("streams progress events, then the result", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      streamReply([
        { thinking: "Looking at the log." },
        { tool: "get_ride_log", input: {} },
      ]),
      streamReply([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      streamReply([{ text: "Enjoy!" }]),
    );
    const res = await api.post("/api/trips/plan/stream", { query: QUERY });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/event-stream/);

    const events = await readEvents(res);
    const names = events.map((e) => e.event);
    assert.ok(names.includes("thinking"));
    assert.deepEqual(
      events.filter((e) => e.event === "tool_call").map((e) => e.data.name),
      ["get_ride_log", "save_itinerary"],
    );
    assert.ok(
      events.some(
        (e) =>
          e.event === "tool_end" && e.data.summary === "1 credits in your log",
      ),
    );
    assert.equal(names.at(-1), "done");
    const { result } = events.at(-1).data;
    assert.equal(result.answer, "Enjoy!");
    assert.equal(result.itinerary.totalNewCredits, 2);
  });

  it("sends an error event when planning fails part-way", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      errorReply(401, "authentication_error"),
    );
    const res = await api.post("/api/trips/plan/stream", { query: QUERY });
    const events = await readEvents(res);
    assert.deepEqual(events.at(-1), {
      event: "error",
      data: {
        error: "Claude API key is missing or invalid",
        code: "claude_auth",
      },
    });
  });

  it("sends a friendly error event when a plan hits the cost ceiling", async () => {
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      streamReply([{ tool: "get_ride_log", input: {} }], {
        inputTokens: 300_000,
      }),
    );
    const res = await api.post("/api/trips/plan/stream", { query: QUERY });
    const last = (await readEvents(res)).at(-1);
    assert.equal(last.event, "error");
    assert.equal(last.data.code, "plan_limit_cost");
    assert.match(last.data.error, /too big to plan/);
  });
});
