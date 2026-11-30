import "./helpers/env.js";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { todayIso, assertNotPast } from "../src/lib/dates.js";
import {
  estimateCostUsd,
  PlanLimitError,
  LIMITS,
} from "../src/agent/limits.js";
import {
  publicErrorMessage,
  errorStatus,
  errorCode,
} from "../src/lib/errors.js";

describe("dates", () => {
  it("formats today as YYYY-MM-DD in local time", () => {
    assert.equal(todayIso(new Date(2027, 4, 9, 23, 30)), "2027-05-09");
    assert.match(todayIso(), /^\d{4}-\d{2}-\d{2}$/);
  });

  it("allows today and future dates, rejects past ones", () => {
    assert.doesNotThrow(() => assertNotPast(todayIso()));
    assert.doesNotThrow(() => assertNotPast("2099-01-01"));
    assert.throws(
      () => assertNotPast("2001-01-01", "startDate"),
      /startDate 2001-01-01 is in the past/,
    );
  });
});

describe("cost estimate", () => {
  const usage = {
    inputTokens: 1_000_000,
    outputTokens: 100_000,
    cacheReadTokens: 1_000_000,
    cacheWriteTokens: 100_000,
  };

  it("uses each model’s list prices", () => {
    // Sonnet 5.5: $2 in, $10 out, $0.10 cache read, $2.50 cache write per million.
    assert.equal(
      estimateCostUsd("claude-sonnet-5-5", usage),
      2 + 1 + 0.1 + 0.25,
    );
    assert.equal(estimateCostUsd("claude-opus-5-5", usage), 4 + 2 + 0.2 + 0.5);
    assert.ok(estimateCostUsd("claude-haiku-5-5", usage) < 0.2);
  });

  it("returns null for models without prices", () => {
    assert.equal(estimateCostUsd("claude-something-else", usage), null);
  });
});

describe("limits", () => {
  it("has sensible defaults", () => {
    assert.equal(LIMITS.timeoutSeconds, 180);
    assert.equal(LIMITS.maxIterations, 15);
    assert.equal(LIMITS.maxCostUsd, 0.5);
    assert.equal(LIMITS.maxTripDays, 14);
    assert.ok(LIMITS.taskBudgetTokens >= 20000);
  });
});

describe("errors", () => {
  const apiError = (Cls, status) =>
    new Cls(
      status,
      { type: "error", error: { type: "x", message: "secret detail" } },
      "secret detail",
      new Headers(),
    );

  it("maps Claude errors to safe messages and statuses", () => {
    const auth = apiError(Anthropic.AuthenticationError, 401);
    assert.equal(
      publicErrorMessage(auth),
      "Claude API key is missing or invalid",
    );
    assert.equal(errorCode(auth), "claude_auth");

    const limited = apiError(Anthropic.RateLimitError, 429);
    assert.equal(errorStatus(limited), 503);
    assert.equal(errorCode(limited), "claude_rate_limited");

    const other = apiError(Anthropic.InternalServerError, 500);
    assert.equal(errorStatus(other), 502);
    assert.ok(!publicErrorMessage(other).includes("secret"));
  });

  it("passes plan-limit errors through with their own code", () => {
    const err = new PlanLimitError("cost", "Too big");
    assert.equal(publicErrorMessage(err), "Too big");
    assert.equal(errorStatus(err), 422);
    assert.equal(errorCode(err), "plan_limit_cost");
  });
});
