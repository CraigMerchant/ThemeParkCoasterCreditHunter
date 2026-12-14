// Limits that stop one plan from running up a big bill. All configurable in .env.
const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

export const LIMITS = {
  // Wall-clock limit for the whole plan, in seconds.
  timeoutSeconds: num("PLAN_TIMEOUT_SECONDS", 180),
  // Max Claude calls in the tool loop.
  maxIterations: num("PLAN_MAX_ITERATIONS", 15),
  // Estimated spend ceiling per plan, in US dollars. Checked after each Claude call.
  maxCostUsd: num("PLAN_MAX_COST_USD", 0.5),
  // Token budget Claude is told about so it paces itself (task budget beta, min 20000).
  taskBudgetTokens: Math.max(20000, num("PLAN_TASK_BUDGET_TOKENS", 80000)),
  // Longest trip we'll plan, in days (checked by the topic guard).
  maxTripDays: num("PLAN_MAX_TRIP_DAYS", 14),
};

// $ per million tokens: input, output, cache read, cache write (5-minute TTL).
const PRICES = {
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    // Haiku 5.5 has a second rate card for prompts over 100K tokens.
    long: {
      overTokens: 100_000,
      input: 0.5,
      output: 2.5,
      cacheRead: 0.05,
      cacheWrite: 0.625,
    },
  },
};

// Estimated cost of one Claude call's usage, or null for a model we have no
// prices for. (Call it per call: the long-prompt rate depends on each call's size.)
export function estimateCostUsd(model, usage) {
  let p = PRICES[model];
  if (!p) return null;
  const promptTokens =
    usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  if (p.long && promptTokens > p.long.overTokens) p = p.long;
  return (
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      usage.cacheReadTokens * p.cacheRead +
      usage.cacheWriteTokens * p.cacheWrite) /
    1e6
  );
}

export class PlanLimitError extends Error {
  constructor(limit, message) {
    super(message);
    this.name = "PlanLimitError";
    this.limit = limit; // 'timeout' | 'cost' | 'iterations'
    this.status = 422;
    this.code = "plan_limit";
  }
}

export const LIMIT_MESSAGES = {
  timeout:
    "This trip took too long to plan. Try a shorter trip or fewer parks.",
  cost: "This trip is too big to plan in one go. Try a shorter trip or a smaller area.",
  iterations:
    "This trip needed more steps than we allow. Try a shorter trip or fewer parks.",
};
