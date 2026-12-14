// Its own file because the limit is fixed when the routes load.
import assert from "node:assert/strict";
process.env.PLAN_RATE_LIMIT_TEST = "2";
const { fakeClaude } = await import("./helpers/env.ts");
const { describe, it, after } = await import("node:test");
const { verdict } = await import("./helpers/fakeClaude.ts");
const { startApp } = await import("./helpers/server.ts");
const { closePool } = await import("./helpers/db.ts");

const api = await startApp();
after(async () => {
  await api.stop();
  await closePool();
});

describe("rate limiting", () => {
  it("allows PLAN_RATE_LIMIT requests, then answers 429 without calling Claude", async () => {
    for (let i = 0; i < 2; i++) {
      fakeClaude.push(verdict(false, "Off topic."));
      assert.equal(
        (
          await api.post("/api/trips/plan", {
            query: "What is the capital of France?",
          })
        ).status,
        422,
      );
    }
    const before = fakeClaude.requests.length;
    const res = await api.post("/api/trips/plan", {
      query: "What is the capital of France?",
    });
    assert.equal(res.status, 429);
    assert.equal(((await res.json()) as any).code, "rate_limited");
    assert.ok(res.headers.get("ratelimit"), "sends standard RateLimit headers");
    assert.equal(fakeClaude.requests.length, before);
  });
});
