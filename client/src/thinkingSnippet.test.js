// Run with: node --test src/thinkingSnippet.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { thinkingSnippet } from "./thinkingSnippet.js";

test("short reasoning is shown as is", () => {
  assert.equal(
    thinkingSnippet("  Checking the ride log.  "),
    "Checking the ride log.",
  );
});

test("long reasoning starts at a sentence, never mid-word", () => {
  const text =
    "Walibi Holland is about an hour from Amsterdam and has five new coasters. " +
    "The next stop would be Efteling, roughly an hour away. ".repeat(10) +
    "I'm settling on a four-day plan.";
  const shown = thinkingSnippet(text, 200);
  assert.ok(shown.length <= 200);
  assert.match(shown, /^The next stop|^I'm settling/);
  assert.ok(shown.endsWith("I'm settling on a four-day plan."));
});

test("starts after a paragraph break", () => {
  const text =
    "x".repeat(300) +
    "\n\nNew paragraph about drive times and which park comes first on day two.";
  assert.equal(
    thinkingSnippet(text, 120),
    "New paragraph about drive times and which park comes first on day two.",
  );
});

test("without a sentence break, starts at a word and marks the cut", () => {
  const text = "word ".repeat(200).trim();
  const shown = thinkingSnippet(text, 50);
  assert.ok(shown.startsWith("…word"));
  assert.ok(!shown.startsWith("…ord"));
});
