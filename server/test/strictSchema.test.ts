import "./helpers/env.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { strictSchema } from "../src/lib/strictSchema.ts";
import { saveItineraryTool } from "../src/agent/tools/saveItinerary.ts";
import { validPlan } from "./helpers/fixtures.ts";

describe("strictSchema", () => {
  it("drops keywords strict mode doesn't support and closes every object", () => {
    const out = strictSchema({
      $schema: "x",
      type: "object",
      properties: {
        n: { type: "integer", minimum: 0, maximum: 10 },
        list: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: { s: { type: "string", minLength: 1 } },
          },
        },
        // A property literally named "minimum" must survive.
        minimum: { type: "string" },
      },
      required: ["n"],
    });
    assert.deepEqual(out, {
      type: "object",
      properties: {
        n: { type: "integer" },
        list: {
          type: "array",
          items: {
            type: "object",
            properties: { s: { type: "string" } },
            additionalProperties: false,
          },
        },
        minimum: { type: "string" },
      },
      required: ["n"],
      additionalProperties: false,
    });
  });
});

describe("save_itinerary", () => {
  const tool = saveItineraryTool({ onSave() {} });

  it("is a strict tool with a strict-compatible schema", () => {
    assert.equal(tool.strict, true);
    const json = JSON.stringify((tool as any).input_schema);
    for (const keyword of ["minimum", "maximum", "minItems", "$schema"]) {
      assert.ok(!json.includes(`"${keyword}"`), `${keyword} removed`);
    }
  });

  it("rejects plans longer than the trip asked for", async () => {
    const oneDay = saveItineraryTool({ onSave() {}, maxDays: 1 });
    const plan = validPlan();
    plan.days.push({ ...plan.days[0], dayNumber: 2, date: null, stops: [] });
    await assert.rejects(
      Promise.resolve(oneDay.run(plan)),
      /asked for a 1-day trip but the plan has 2 days/,
    );
    await assert.doesNotReject(Promise.resolve(oneDay.run(validPlan())));
  });

  it("still enforces the full rules when parsing", () => {
    assert.doesNotThrow(() => tool.parse(validPlan()));
    assert.throws(
      () => tool.parse({ ...validPlan(), days: [] }),
      "at least one day",
    );
    const plan = validPlan();
    plan.days[0].stops[0].conditions.crowdLevel = 11;
    assert.throws(() => tool.parse(plan), "crowd level 1-10");
  });
});
