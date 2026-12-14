import "./helpers/env.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  todayIso,
  assertNotPast,
  resolveTripWindow,
} from "../src/lib/dates.ts";
import { dateContext } from "../src/agent/tripPlanner.ts";
import {
  estimateCostUsd,
  PlanLimitError,
  LIMITS,
} from "../src/agent/limits.ts";
import {
  publicErrorMessage,
  errorStatus,
  errorCode,
} from "../src/lib/errors.ts";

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

describe("resolveTripWindow", () => {
  const nov30 = new Date(2026, 10, 30); // 30 November 2026

  it("moves a month that has already passed this year to next year", () => {
    assert.deepEqual(resolveTripWindow({ month: 5, year: null }, nov30), {
      start: "2027-05-01",
      end: "2027-05-31",
      label: "May 2027",
      year: 2027,
      assumedYear: true,
    });
    assert.equal(resolveTripWindow({ month: 1 }, nov30).label, "January 2027");
  });

  it("keeps a later month in this year", () => {
    const dec = resolveTripWindow({ month: 12 }, new Date(2026, 4, 10));
    assert.equal(dec.label, "December 2026");
    assert.equal(dec.end, "2026-12-31");
  });

  it("starts the current month from today", () => {
    const now = resolveTripWindow({ month: 11 }, nov30);
    assert.equal(now.start, "2026-11-30");
    assert.equal(now.end, "2026-11-30");
  });

  it("uses an explicit future year, and moves an explicit past one forward", () => {
    assert.equal(
      resolveTripWindow({ month: 5, year: 2028 }, nov30).label,
      "May 2028",
    );
    assert.equal(
      resolveTripWindow({ month: 5, year: 2026 }, nov30).label,
      "May 2027",
    );
    assert.equal(
      resolveTripWindow({ month: 5, year: 2028 }, nov30).assumedYear,
      false,
    );
  });

  it("handles February in leap years", () => {
    assert.equal(
      resolveTripWindow({ month: 2 }, new Date(2027, 5, 1)).end,
      "2028-02-29",
    );
  });

  it("returns null without a valid month", () => {
    assert.equal(resolveTripWindow({ month: null }, nov30), null);
    assert.equal(resolveTripWindow({ month: 13 }, nov30), null);
    assert.equal(resolveTripWindow(undefined, nov30), null);
  });
});

describe("dateContext", () => {
  it("adds the trip length when known", () => {
    assert.equal(
      dateContext(null, "2026-11-30", 1),
      "Today's date is 2026-11-30.\nTrip length: 1 day. Plan exactly that many days.",
    );
  });

  it("states today and, when known, the trip window", () => {
    assert.equal(
      dateContext(null, "2026-11-30"),
      "Today's date is 2026-11-30.",
    );
    const window = resolveTripWindow({ month: 5 }, new Date(2026, 10, 30));
    assert.equal(
      dateContext(window, "2026-11-30"),
      "Today's date is 2026-11-30.\nTrip window: May 2027, 2027-05-01 to 2027-05-31. Choose the trip dates inside this window.",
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
    assert.ok(
      estimateCostUsd("claude-haiku-5-5", usage) > 0.5,
      "over 100K tokens: the higher rate card",
    );
  });

  it("uses Haiku 5.5's higher rate card for prompts over 100K tokens", () => {
    const small = {
      inputTokens: 100_000,
      outputTokens: 1000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    const big = { ...small, inputTokens: 100_001 };
    assert.ok(
      Math.abs(estimateCostUsd("claude-haiku-5-5", small) - (0.01 + 0.0005)) <
        1e-9,
    );
    assert.ok(
      Math.abs(
        estimateCostUsd("claude-haiku-5-5", big) -
          (100_001 * 0.5 + 1000 * 2.5) / 1e6,
      ) < 1e-9,
    );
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
