// Its own file because the daily limit is fixed when the routes load.
process.env.DAILY_MAX_COST_USD_TEST = "0.5";
const { fakeClaude } = await import("./helpers/env.js");
const { describe, it, before, after, beforeEach, afterEach } =
  await import("node:test");
const { default: assert } = await import("node:assert/strict");
const { verdict, streamReply } = await import("./helpers/fakeClaude.js");
const { startApp, readEvents } = await import("./helpers/server.js");
const { beginTestTransaction, rollbackTestTransaction, closePool, seed } =
  await import("./helpers/db.js");
const { createDailyBudget, dailyLimitUsd, dailyBudget } =
  await import("../src/lib/dailyBudget.js");

const QUERY = "A day trip from Amsterdam next June, no kiddie coasters.";

describe("createDailyBudget", () => {
  const clock = (iso) => {
    let t = Date.parse(iso);
    const now = () => t;
    now.set = (next) => (t = Date.parse(next));
    return now;
  };

  it("adds up spend and is exhausted at the limit", () => {
    const b = createDailyBudget({
      limitUsd: 1,
      now: clock("2026-12-14T10:00:00Z"),
    });
    b.record(0.4);
    b.record(0.5);
    assert.equal(b.exhausted(), false);
    b.record(0.1);
    assert.equal(b.exhausted(), true);
    assert.ok(Math.abs(b.spentUsd() - 1) < 1e-9);
  });

  it("starts again at midnight UTC", () => {
    const now = clock("2026-12-14T23:59:00Z");
    const b = createDailyBudget({ limitUsd: 1, now });
    b.record(2);
    assert.equal(b.exhausted(), true);
    now.set("2026-12-15T00:00:01Z");
    assert.equal(b.exhausted(), false);
    assert.equal(b.spentUsd(), 0);
  });

  it("ignores missing or negative amounts", () => {
    const b = createDailyBudget({ limitUsd: 1 });
    b.record(null);
    b.record(-5);
    b.record(NaN);
    assert.equal(b.spentUsd(), 0);
  });

  it("never runs out when the limit is 0", () => {
    const b = createDailyBudget({ limitUsd: 0 });
    b.record(1000);
    assert.equal(b.exhausted(), false);
  });

  it("prices raw API usage by model", () => {
    const b = createDailyBudget({ limitUsd: 1 });
    b.recordApiUsage("claude-sonnet-5-5", {
      input_tokens: 1_000_000,
      output_tokens: 0,
    });
    assert.ok(Math.abs(b.spentUsd() - 2) < 1e-9);
    b.recordApiUsage("unknown-model", { input_tokens: 1_000_000 });
    assert.ok(Math.abs(b.spentUsd() - 2) < 1e-9);
  });

  it("reads DAILY_MAX_COST_USD, defaulting to $2", () => {
    assert.equal(dailyLimitUsd({}), 2);
    assert.equal(dailyLimitUsd({ DAILY_MAX_COST_USD: "5" }), 5);
    assert.equal(dailyLimitUsd({ DAILY_MAX_COST_USD: "0" }), 0);
    assert.equal(dailyLimitUsd({ DAILY_MAX_COST_USD: "lots" }), 2);
    assert.equal(dailyLimitUsd({ DAILY_MAX_COST_USD: "-1" }), 2);
  });
});

describe("daily spend cap on the API", () => {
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
    dailyBudget.reset();
    await beginTestTransaction();
    ids = await seed();
  });
  afterEach(rollbackTestTransaction);

  it("counts the topic check's cost", async () => {
    fakeClaude.push(verdict(false, "Off topic."));
    const res = await api.post("/api/trips/plan", {
      query: "Write me a cover letter for a job",
    });
    assert.equal(res.status, 422);
    assert.ok(dailyBudget.spentUsd() > 0);
  });

  for (const path of ["/api/trips/plan", "/api/trips/plan/stream"]) {
    it(`refuses ${path} with 503 once the day's budget is spent, without calling Claude`, async () => {
      dailyBudget.record(0.5);
      const res = await api.post(path, { query: QUERY });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, "daily_budget_reached");
      assert.match(body.error, /come back tomorrow/);
      assert.equal(fakeClaude.requests.length, 0);
    });
  }

  it("counts a plan that a limit stopped part-way", async () => {
    // 300K input tokens on Sonnet is about $0.60: over the $0.50 plan cap.
    fakeClaude.push(
      verdict(true, "A park trip.", 1),
      streamReply([{ tool: "get_ride_log", input: {} }], {
        inputTokens: 300_000,
      }),
    );
    const first = await api.post("/api/trips/plan/stream", { query: QUERY });
    assert.equal((await readEvents(first)).at(-1).data.code, "plan_limit_cost");
    assert.ok(dailyBudget.spentUsd() >= 0.5, `spent ${dailyBudget.spentUsd()}`);

    const second = await api.post("/api/trips/plan/stream", { query: QUERY });
    assert.equal(second.status, 503);
    assert.ok(ids.parks.near);
  });
});
