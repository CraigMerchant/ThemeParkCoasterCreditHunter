// Its own file because the app reads TRUST_PROXY when it loads.
process.env.TRUST_PROXY_TEST = "1";
process.env.PLAN_RATE_LIMIT_TEST = "1";
const { fakeClaude } = await import("./helpers/env.js");
const { describe, it, after } = await import("node:test");
const { default: assert } = await import("node:assert/strict");
const { verdict } = await import("./helpers/fakeClaude.js");
const { startApp } = await import("./helpers/server.js");
const { closePool } = await import("./helpers/db.js");
const { trustProxySetting } = await import("../src/lib/trustProxy.js");

describe("trustProxySetting", () => {
  it("trusts one hop on Railway and nothing elsewhere by default", () => {
    assert.equal(trustProxySetting({}), false);
    assert.equal(trustProxySetting({ RAILWAY_ENVIRONMENT: "production" }), 1);
    assert.equal(
      trustProxySetting({ RAILWAY_ENVIRONMENT_NAME: "production" }),
      1,
    );
  });

  it("reads TRUST_PROXY", () => {
    assert.equal(trustProxySetting({ TRUST_PROXY: "2" }), 2);
    assert.equal(trustProxySetting({ TRUST_PROXY: "true" }), true);
    assert.equal(
      trustProxySetting({ TRUST_PROXY: "false", RAILWAY_ENVIRONMENT: "x" }),
      false,
    );
    assert.equal(trustProxySetting({ TRUST_PROXY: "loopback" }), "loopback");
  });
});

const api = await startApp();
after(async () => {
  await api.stop();
  await closePool();
});

describe("rate limiting behind a proxy", () => {
  const post = (ip) =>
    fetch(`${api.base}/api/trips/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: JSON.stringify({ query: "What is the capital of France?" }),
    });

  it("limits each visitor by their own IP, not the proxy's", async () => {
    fakeClaude.push(verdict(false, "Off topic."), verdict(false, "Off topic."));
    assert.equal((await post("203.0.113.1")).status, 422);
    assert.equal((await post("203.0.113.1")).status, 429);
    // A second visitor through the same proxy still gets their own allowance.
    assert.equal((await post("203.0.113.2")).status, 422);
  });
});
