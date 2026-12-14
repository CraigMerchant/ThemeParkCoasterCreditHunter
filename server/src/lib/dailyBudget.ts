// A ceiling on what the whole API spends on Claude in one day, across every
// visitor, so a public demo link can't run up a big bill. Each plan already
// has its own cap (PLAN_MAX_COST_USD); this one covers all plans together.
//
// DAILY_MAX_COST_USD (default 2) is in US dollars of estimated spend, reset at
// midnight UTC. Set it to 0 to turn the cap off. The total is kept in memory,
// so it resets when the server restarts and is per instance.
import { estimateCostUsd } from "../agent/limits.ts";

export function dailyLimitUsd(env = process.env) {
  const v = Number(env.DAILY_MAX_COST_USD);
  return env.DAILY_MAX_COST_USD != null &&
    env.DAILY_MAX_COST_USD !== "" &&
    Number.isFinite(v) &&
    v >= 0
    ? v
    : 2;
}

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

export function createDailyBudget({
  limitUsd = dailyLimitUsd(),
  now = Date.now,
} = {}) {
  let day = utcDay(now());
  let spent = 0;
  const roll = () => {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      spent = 0;
    }
  };
  return {
    limitUsd,
    /** Adds estimated spend in US dollars. */
    record(usd: number | null | undefined) {
      roll();
      if (typeof usd === "number" && Number.isFinite(usd) && usd > 0)
        spent += usd;
    },
    /** Adds one Claude call's raw API usage, priced by model. */
    recordApiUsage(
      model: string,
      usage:
        | {
            input_tokens?: number | null;
            output_tokens?: number | null;
            cache_read_input_tokens?: number | null;
            cache_creation_input_tokens?: number | null;
          }
        | null
        | undefined,
    ) {
      this.record(
        estimateCostUsd(model, {
          inputTokens: usage?.input_tokens ?? 0,
          outputTokens: usage?.output_tokens ?? 0,
          cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
        }),
      );
    },
    spentUsd() {
      roll();
      return spent;
    },
    exhausted() {
      roll();
      return limitUsd > 0 && spent >= limitUsd;
    },
    reset() {
      day = utcDay(now());
      spent = 0;
    },
  };
}

export const dailyBudget = createDailyBudget();
