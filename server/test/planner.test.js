import { fakeClaude } from "./helpers/env.js";
import { describe, it, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { planTrip } from "../src/agent/tripPlanner.js";
import { LIMITS } from "../src/agent/limits.js";
import { PlanLimitError } from "../src/agent/limits.js";
import { streamReply, messageReply } from "./helpers/fakeClaude.js";
import { validPlan } from "./helpers/fixtures.js";
import {
  USER_ID,
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
} from "./helpers/db.js";
import { todayIso } from "../src/lib/dates.js";

const defaults = { ...LIMITS };
let ids;

beforeEach(async () => {
  fakeClaude.reset();
  Object.assign(LIMITS, defaults);
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);
after(closePool);

function collectEvents() {
  const events = [];
  return { events, onEvent: (name, data) => events.push({ name, data }) };
}

// The usual three-step run: read the ride log, save a plan, summarise.
function queueHappyPath() {
  fakeClaude.push(
    streamReply([
      { thinking: "Checking the log." },
      { tool: "get_ride_log", input: { coastersOnly: true } },
    ]),
    streamReply([
      { tool: "save_itinerary", input: validPlan({ parkId: ids.parks.near }) },
    ]),
    streamReply([{ text: "Here is your plan." }]),
  );
}

describe("planTrip (streaming)", () => {
  it("runs the tools Claude asks for and returns the saved itinerary", async () => {
    queueHappyPath();
    const { events, onEvent } = collectEvents();
    const result = await planTrip("A day trip from Amsterdam", {
      userId: USER_ID,
      onEvent,
    });

    assert.equal(result.answer, "Here is your plan.");
    assert.equal(result.itinerary.title, "Test trip");
    assert.equal(
      result.itinerary.days[0].stops[0].parkUrl,
      "https://themeparkatlas.app/parks/test-park-near",
      "links are added from the database",
    );
    assert.equal(result.stopReason, "end_turn");
    assert.equal(result.limitReached, null);
    assert.equal(result.usage.apiCalls, 3);
    assert.equal(result.usage.inputTokens, 300);
    assert.ok(result.usage.estCostUsd > 0);

    const names = events.map((e) => e.name);
    assert.ok(names.includes("thinking"));
    assert.ok(names.includes("text"));
    const toolEnds = events
      .filter((e) => e.name === "tool_end")
      .map((e) => e.data);
    assert.deepEqual(
      toolEnds.map((e) => [e.name, e.ok]),
      [
        ["get_ride_log", true],
        ["save_itinerary", true],
      ],
    );
    assert.equal(toolEnds[0].summary, "1 credits in your log");
  });

  it("sends the real tool result back to Claude", async () => {
    queueHappyPath();
    await planTrip("A day trip from Amsterdam", {
      userId: USER_ID,
      onEvent: () => {},
    });
    const second = fakeClaude.requests[1].body;
    const result = second.messages
      .at(-1)
      .content.find((b) => b.type === "tool_result");
    assert.ok(result, "second request carries the tool result");
    assert.match(JSON.stringify(result.content), /Big Thriller/);
  });

  it("builds the request with caching, date, budget and fallback settings", async () => {
    queueHappyPath();
    await planTrip("A day trip from Amsterdam", {
      userId: USER_ID,
      onEvent: () => {},
    });
    const { body, headers } = fakeClaude.requests[0];

    assert.equal(body.model, "claude-sonnet-5-5");
    assert.equal(body.stream, true);
    assert.deepEqual(body.cache_control, { type: "ephemeral" });
    assert.deepEqual(body.system[0].cache_control, { type: "ephemeral" });
    assert.deepEqual(body.thinking, {
      type: "adaptive",
      display: "summarized",
    });
    assert.equal(body.output_config.effort, "medium");
    assert.deepEqual(body.output_config.task_budget, {
      type: "tokens",
      total: LIMITS.taskBudgetTokens,
    });
    assert.equal(body.fallbacks, "default");
    assert.equal(
      body.tools.find((t) => t.name === "save_itinerary").strict,
      true,
    );
    assert.match(headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
    assert.match(headers["anthropic-beta"], /task-budgets-2026-03-13/);
    assert.deepEqual(body.tools.map((t) => t.name).sort(), [
      "check_opening",
      "find_parks_near",
      "get_coasters",
      "get_ride_log",
      "get_travel_time",
      "save_itinerary",
    ]);

    // Today's date is its own first block, so the system prompt stays cacheable.
    const [dateBlock, queryBlock] = body.messages[0].content;
    assert.equal(dateBlock.text, `Today's date is ${todayIso()}.`);
    assert.equal(queryBlock.text, "A day trip from Amsterdam");
    assert.ok(!JSON.stringify(body.system).includes(todayIso()));
  });

  it("closes the progress step when a tool call fails validation", async () => {
    const broken = validPlan({ parkId: ids.parks.near });
    delete broken.days[0].stops[0].rideAll; // fails ItinerarySchema before run()
    fakeClaude.push(
      streamReply([{ tool: "save_itinerary", input: broken }]),
      streamReply([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      streamReply([{ text: "Saved." }]),
    );
    const { events, onEvent } = collectEvents();
    const result = await planTrip("A trip", { userId: USER_ID, onEvent });

    const calls = events.filter((e) => e.name === "tool_call").length;
    const ends = events.filter((e) => e.name === "tool_end").map((e) => e.data);
    assert.equal(calls, 2);
    assert.deepEqual(
      ends.map((e) => [e.name, e.ok, e.summary]),
      [
        ["save_itinerary", false, "adjusting and trying again"],
        ["save_itinerary", true, "2 new credits planned"],
      ],
      "every tool call gets a tool_end, so no step is left hanging",
    );
    assert.equal(result.itinerary.title, "Test trip");
  });

  it("reports tool errors back to Claude instead of crashing", async () => {
    fakeClaude.push(
      streamReply([
        {
          tool: "check_opening",
          input: {
            parkIds: [ids.parks.near],
            startDate: "2020-01-01",
            endDate: "2020-01-02",
          },
        },
      ]),
      streamReply([{ text: "Those dates are past, so I picked new ones." }]),
    );
    const { events, onEvent } = collectEvents();
    const result = await planTrip("A trip", { userId: USER_ID, onEvent });

    const toolResult = fakeClaude.requests[1].body.messages
      .at(-1)
      .content.find((b) => b.type === "tool_result");
    assert.equal(toolResult.is_error, true);
    assert.match(JSON.stringify(toolResult.content), /in the past/);
    const failed = events.find((e) => e.name === "tool_end").data;
    assert.equal(failed.ok, false);
    assert.equal(
      failed.summary,
      "adjusting and trying again",
      "the raw error is not shown to users",
    );
    assert.equal(result.itinerary, null);
  });

  it("only ever reads the requesting user's ride log", async () => {
    fakeClaude.push(
      streamReply([{ tool: "get_ride_log", input: {} }]),
      streamReply([{ text: "done" }]),
    );
    await planTrip("A trip", {
      userId: "33333333-3333-4333-8333-333333333333",
      onEvent: () => {},
    });
    const toolResult = fakeClaude.requests[1].body.messages
      .at(-1)
      .content.find((b) => b.type === "tool_result");
    assert.match(JSON.stringify(toolResult.content), /\\"count\\":0/);
  });
});

describe("planTrip on other models", () => {
  it("leaves out server-side fallbacks on Haiku 5.5, which doesn't have them", async () => {
    fakeClaude.push(streamReply([{ text: "Done." }]));
    await planTrip("A trip", {
      userId: USER_ID,
      onEvent: () => {},
      model: "claude-haiku-5-5",
    });
    const { body, headers } = fakeClaude.requests[0];
    assert.equal(body.model, "claude-haiku-5-5");
    assert.equal("fallbacks" in body, false);
    assert.doesNotMatch(headers["anthropic-beta"], /server-side-fallback/);
    // The rest of the request is the same on Haiku.
    assert.match(headers["anthropic-beta"], /task-budgets-2026-03-13/);
    assert.deepEqual(body.thinking, {
      type: "adaptive",
      display: "summarized",
    });
    assert.equal(body.output_config.effort, "medium");
    assert.equal(
      body.tools.find((t) => t.name === "save_itinerary").strict,
      true,
    );
  });

  it("keeps fallbacks on Sonnet and Opus 5.5", async () => {
    for (const model of ["claude-sonnet-5-5", "claude-opus-5-5"]) {
      fakeClaude.reset();
      fakeClaude.push(streamReply([{ text: "Done." }]));
      await planTrip("A trip", { userId: USER_ID, onEvent: () => {}, model });
      assert.equal(fakeClaude.requests[0].body.fallbacks, "default", model);
    }
  });
});

describe("planTrip (non-streaming)", () => {
  it("works without onEvent", async () => {
    fakeClaude.push(
      messageReply([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      messageReply([{ text: "Saved." }]),
    );
    const result = await planTrip("A trip", { userId: USER_ID });
    assert.ok(!fakeClaude.requests[0].body.stream);
    assert.equal(result.itinerary.totalNewCredits, 2);
    assert.equal(result.answer, "Saved.");
  });
});

describe("planTrip limits", () => {
  it("stops once the estimated cost passes the ceiling", async () => {
    // 300k input tokens on Sonnet 5.5 is about $0.60, over the $0.50 default.
    fakeClaude.push(
      streamReply([{ tool: "get_ride_log", input: {} }], {
        inputTokens: 300_000,
      }),
      streamReply([{ text: "should never be requested" }]),
    );
    await assert.rejects(
      planTrip("A trip", { userId: USER_ID, onEvent: () => {} }),
      (err) => err instanceof PlanLimitError && err.limit === "cost",
    );
    assert.equal(
      fakeClaude.requests.length,
      1,
      "no further Claude calls after the ceiling",
    );
  });

  it("never stops on the call that saves the plan", async () => {
    fakeClaude.push(
      streamReply(
        [
          {
            tool: "save_itinerary",
            input: validPlan({ parkId: ids.parks.near }),
          },
        ],
        { inputTokens: 300_000 },
      ),
      streamReply([{ text: "Done." }]),
    );
    const result = await planTrip("A trip", {
      userId: USER_ID,
      onEvent: () => {},
    });
    assert.equal(result.itinerary.title, "Test trip");
  });

  it("stops after the maximum number of Claude calls", async () => {
    LIMITS.maxIterations = 3;
    for (let i = 0; i < 5; i++)
      fakeClaude.push(streamReply([{ tool: "get_ride_log", input: {} }]));
    await assert.rejects(
      planTrip("A trip", { userId: USER_ID, onEvent: () => {} }),
      (err) => err instanceof PlanLimitError && err.limit === "iterations",
    );
    assert.equal(fakeClaude.requests.length, 3);
    assert.equal(
      fakeClaude.requests[0].body.max_iterations,
      undefined,
      "the loop cap stays client-side",
    );
  });

  it("times out a slow plan", async () => {
    LIMITS.timeoutSeconds = 1;
    fakeClaude.push(streamReply([{ text: "too slow" }], { delayMs: 2500 }));
    const started = Date.now();
    await assert.rejects(
      planTrip("A trip", { userId: USER_ID, onEvent: () => {} }),
      (err) => err instanceof PlanLimitError && err.limit === "timeout",
    );
    assert.ok(
      Date.now() - started < 2400,
      "gave up before the slow reply arrived",
    );
  });

  it("cancels when the caller aborts, without calling it a limit", async () => {
    fakeClaude.push(streamReply([{ text: "slow" }], { delayMs: 2000 }));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    await assert.rejects(
      planTrip("A trip", {
        userId: USER_ID,
        onEvent: () => {},
        signal: controller.signal,
      }),
      (err) => !(err instanceof PlanLimitError),
    );
  });
});
