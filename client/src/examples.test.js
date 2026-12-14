import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EXAMPLES,
  findExample,
  exampleFromUrl,
  urlWithExample,
  exampleCredit,
} from "./examples.js";

test("every example has a saved plan", () => {
  assert.ok(EXAMPLES.length > 0);
  for (const e of EXAMPLES) {
    assert.ok(e.id && e.label && e.query, e.id);
    assert.ok(e.result.itinerary.days.length > 0, e.id);
    assert.ok(e.result.example.costUsd > 0, e.id);
  }
});

test("reads the example from the URL", () => {
  const id = EXAMPLES[0].id;
  assert.equal(
    exampleFromUrl(`https://x.test/?example=${id}`),
    findExample(id),
  );
  assert.equal(exampleFromUrl("https://x.test/?example=nope"), null);
  assert.equal(exampleFromUrl("https://x.test/"), null);
});

test("sets and clears ?example= and keeps the rest of the URL", () => {
  assert.equal(
    urlWithExample("https://x.test/a?b=1#c", "tokyo"),
    "https://x.test/a?b=1&example=tokyo#c",
  );
  assert.equal(
    urlWithExample("https://x.test/?example=tokyo&b=1", null),
    "https://x.test/?b=1",
  );
});

test("credits the model, date, time and cost", () => {
  assert.equal(
    exampleCredit(
      "claude-haiku-5-5",
      { plannedAt: "2026-11-30T15:48:02Z", seconds: 52, costUsd: 0.011444 },
      "en-GB",
    ),
    "Planned by claude-haiku-5-5 on 30 Nov 2026 in 52s for $0.011",
  );
});
