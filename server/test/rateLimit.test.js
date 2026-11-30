// Its own file because the limit is fixed when the routes load.
process.env.PLAN_RATE_LIMIT_TEST = "2";
const { fakeClaude } = await import("./helpers/env.js");
const { describe, it, after } = await import("node:test");
const { default: assert } = await import("node:assert/strict");
const { verdict } = await import("./helpers/fakeClaude.js");
const { startApp } = await import("./helpers/server.js");
const { closePool } = await import("./helpers/db.js");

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
    assert.equal((await res.json()).code, "rate_limited");
    assert.ok(res.headers.get("ratelimit"), "sends standard RateLimit headers");
    assert.equal(fakeClaude.requests.length, before);
  });
});
