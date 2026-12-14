import { fakeClaude, fakeOpenRouter } from "./helpers/env.ts";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { planTrip } from "../src/agent/tripPlanner.ts";
import { LIMITS } from "../src/agent/limits.ts";
import { chatReply, chatStream } from "./helpers/fakeOpenRouter.ts";
import { verdict } from "./helpers/fakeClaude.ts";
import { validPlan } from "./helpers/fixtures.ts";
import { startApp } from "./helpers/server.ts";
import { resetOpenRouterClient } from "../src/lib/openrouter.ts";
import {
  allowedModels,
  DEFAULT_MODEL,
  providerFor,
} from "../src/lib/models.ts";
import {
  USER_ID,
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
} from "./helpers/db.ts";

const MODEL = "openai/gpt-test";
const defaults = { ...LIMITS };
let ids: Awaited<ReturnType<typeof seed>>;
let api: Awaited<ReturnType<typeof startApp>>;

before(async () => {
  api = await startApp();
});
after(async () => {
  await api.stop();
  await closePool();
});
beforeEach(async () => {
  fakeClaude.reset();
  fakeOpenRouter.reset();
  Object.assign(LIMITS, defaults);
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);

const happyPath = (reply: typeof chatReply) =>
  fakeOpenRouter.push(
    reply([{ tool: "get_ride_log", input: { coastersOnly: true } }], {
      cost: 0.002,
    }),
    reply(
      [
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ],
      { cost: 0.003 },
    ),
    reply([{ text: "Here is your plan." }], { cost: 0.001 }),
  );

describe("models", () => {
  it("sends ids with a slash to OpenRouter and the rest to Anthropic", () => {
    assert.equal(providerFor("openai/gpt-5.2"), "openrouter");
    assert.equal(providerFor("claude-haiku-5-5"), "anthropic");
  });

  it("allows the default model plus PLANNER_MODELS", () => {
    assert.deepEqual(
      allowedModels({
        CLAUDE_MODEL: "claude-haiku-5-5",
        PLANNER_MODELS: " claude-sonnet-5-5, openai/gpt-5.2 ,,claude-haiku-5-5",
      }),
      ["claude-haiku-5-5", "claude-sonnet-5-5", "openai/gpt-5.2"],
    );
    assert.deepEqual(allowedModels({}), [DEFAULT_MODEL]);
  });
});

describe("planTrip on OpenRouter", () => {
  it("runs the tools the model asks for and returns the saved itinerary", async () => {
    happyPath(chatReply);
    const result = await planTrip("4 days near Amsterdam", {
      userId: USER_ID,
      model: MODEL,
    });
    assert.equal(fakeClaude.requests.length, 0, "Anthropic is never called");
    assert.equal(result.provider, "openrouter");
    assert.equal(result.model, MODEL);
    assert.equal(result.answer, "Here is your plan.");
    assert.equal(result.itinerary?.days.length, 1);
    assert.equal(result.promptCache, false);
    assert.equal(result.usage.apiCalls, 3);
    assert.equal(result.usage.inputTokens, 300);
    assert.equal(
      result.usage.estCostUsd,
      0.006,
      "cost from OpenRouter's usage",
    );

    const first = fakeOpenRouter.requests[0];
    assert.equal(first.url, "/api/v1/chat/completions");
    assert.equal(first.headers.authorization, "Bearer test-openrouter-key");
    assert.equal(first.body.model, MODEL);
    assert.equal(first.body.messages[0].role, "system");
    assert.match(first.body.messages[0].content, /Credit Hunter/);
    assert.match(first.body.messages[1].content, /Today's date is/);
    assert.match(first.body.messages[1].content, /4 days near Amsterdam/);
    const save = first.body.tools.find(
      (t: any) => t.function.name === "save_itinerary",
    );
    assert.equal(save.type, "function");
    assert.equal(save.function.parameters.type, "object");

    // The tool result goes back as a tool message for the right call.
    const second = fakeOpenRouter.requests[1].body.messages;
    const toolMsg = second.at(-1);
    assert.equal(toolMsg.role, "tool");
    assert.equal(toolMsg.tool_call_id, "call_1_0");
    assert.match(toolMsg.content, /"count":1/);
    assert.equal(second.at(-2).tool_calls[0].function.name, "get_ride_log");
  });

  it("streams text, thinking and tool steps", async () => {
    fakeOpenRouter.push(
      chatStream([
        { reasoning: "Looking at the log." },
        { tool: "get_ride_log", input: { coastersOnly: true } },
      ]),
      chatStream([
        {
          tool: "save_itinerary",
          input: validPlan({ parkId: ids.parks.near }),
        },
      ]),
      chatStream([{ text: "All planned." }]),
    );
    const events: { name: string; data: any }[] = [];
    const result = await planTrip("A trip", {
      userId: USER_ID,
      model: MODEL,
      onEvent: (name, data) => events.push({ name, data }),
    });
    assert.equal(result.answer, "All planned.");
    assert.equal(result.itinerary?.days.length, 1);
    const names = events.map((e) => e.name);
    assert.ok(names.includes("thinking"));
    assert.deepEqual(
      events.filter((e) => e.name === "tool_end").map((e) => e.data),
      [
        { name: "get_ride_log", ok: true, summary: "1 credits in your log" },
        {
          name: "save_itinerary",
          ok: true,
          summary: "2 new credits planned",
        },
      ],
    );
    assert.equal(
      events
        .filter((e) => e.name === "text")
        .map((e) => e.data.delta)
        .join(""),
      "All planned.",
    );
    assert.equal(fakeOpenRouter.requests[0].body.stream, true);
  });

  it("sends tool errors back to the model instead of crashing", async () => {
    fakeOpenRouter.push(
      chatReply([{ tool: "check_opening", rawArgs: "{not json" }]),
      chatReply([{ tool: "no_such_tool", input: {} }]),
      chatReply([{ text: "Sorry, I couldn't plan that." }]),
    );
    const result = await planTrip("A trip", { userId: USER_ID, model: MODEL });
    assert.equal(result.itinerary, null);
    const [, second, third] = fakeOpenRouter.requests;
    assert.match(second.body.messages.at(-1).content, /^Error: /);
    assert.match(
      third.body.messages.at(-1).content,
      /no tool called no_such_tool/,
    );
  });

  it("stops at the cost ceiling, except on the call that saves the plan", async () => {
    LIMITS.maxCostUsd = 0.01;
    fakeOpenRouter.push(
      chatReply([{ tool: "get_ride_log", input: {} }], { cost: 0.02 }),
    );
    await assert.rejects(
      planTrip("A trip", { userId: USER_ID, model: MODEL }),
      (err: any) => err.code === "plan_limit" && err.limit === "cost",
    );
    assert.equal(fakeOpenRouter.requests.length, 1);

    fakeOpenRouter.reset();
    fakeOpenRouter.push(
      chatReply(
        [
          {
            tool: "save_itinerary",
            input: validPlan({ parkId: ids.parks.near }),
          },
        ],
        { cost: 0.02 },
      ),
      chatReply([{ text: "Saved." }]),
    );
    const saved = await planTrip("A trip", { userId: USER_ID, model: MODEL });
    assert.equal(saved.itinerary?.days.length, 1);
  });

  it("stops after the maximum number of calls", async () => {
    LIMITS.maxIterations = 2;
    fakeOpenRouter.push(
      chatReply([{ tool: "get_ride_log", input: {} }]),
      chatReply([{ tool: "get_ride_log", input: {} }]),
    );
    await assert.rejects(
      planTrip("A trip", { userId: USER_ID, model: MODEL }),
      (err: any) => err.limit === "iterations",
    );
    assert.equal(fakeOpenRouter.requests.length, 2);
  });

  it("says plainly when OPENROUTER_API_KEY is missing", async () => {
    const key = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    resetOpenRouterClient();
    try {
      await assert.rejects(
        planTrip("A trip", { userId: USER_ID, model: MODEL }),
        (err: any) => err.code === "openrouter_auth",
      );
    } finally {
      process.env.OPENROUTER_API_KEY = key;
      resetOpenRouterClient();
    }
  });
});

describe("choosing a model through the API", () => {
  it("lists the models a request may use", async () => {
    const res = await fetch(`${api.base}/api/models`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      default: "claude-sonnet-5-5",
      models: [
        { id: "claude-sonnet-5-5", provider: "anthropic" },
        { id: "claude-haiku-5-5", provider: "anthropic" },
        { id: MODEL, provider: "openrouter" },
      ],
    });
  });

  it("plans with an allowed OpenRouter model", async () => {
    fakeClaude.push(verdict(true, "A park trip.", 1));
    happyPath(chatReply);
    const res = await api.post("/api/trips/plan", {
      query: "A day trip from Amsterdam next June.",
      model: MODEL,
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.provider, "openrouter");
    assert.equal(body.model, MODEL);
  });

  it("refuses a model that isn't allowed, before any model call", async () => {
    const res = await api.post("/api/trips/plan", {
      query: "A day trip from Amsterdam next June.",
      model: "openai/gpt-very-expensive",
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as any).error, /Unknown model/);
    assert.equal(fakeClaude.requests.length, 0);
    assert.equal(fakeOpenRouter.requests.length, 0);
  });

  it("answers a provider error with a safe message", async () => {
    fakeClaude.push(verdict(true, "A park trip.", 1));
    // Nothing queued: the fake OpenRouter answers 500.
    const res = await api.post("/api/trips/plan", {
      query: "A day trip from Amsterdam next June.",
      model: MODEL,
    });
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), {
      error: "OpenRouter request failed",
      code: "openrouter_error",
    });
  });
});
