import { Router, type Request, type Response } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { planTrip, type PlanResult } from "../agent/tripPlanner.ts";
import type { PlanUsage } from "../agent/types.ts";
import { allowedModels, DEFAULT_MODEL } from "../lib/models.ts";
import { checkTopic } from "../agent/topicGuard.ts";
import { errorCode, publicErrorMessage } from "../lib/errors.ts";
import { LIMITS } from "../agent/limits.ts";
import { resolveTripWindow, type TripWindow } from "../lib/dates.ts";
import { dailyBudget } from "../lib/dailyBudget.ts";

const router = Router();

export const MAX_QUERY_LENGTH = 1000;

// Each plan costs real money, so cap how often one client can ask.
// PLAN_RATE_LIMIT plans per PLAN_RATE_WINDOW_MINUTES, per IP.
router.use(
  rateLimit({
    windowMs: Number(process.env.PLAN_RATE_WINDOW_MINUTES || 15) * 60 * 1000,
    limit: Number(process.env.PLAN_RATE_LIMIT || 10),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error:
        "You've planned a lot of trips in a short time. Please wait a few minutes and try again.",
      code: "rate_limited",
    },
  }),
);

const PlanTripBody = z.object({
  query: z
    .string()
    .trim()
    .min(
      10,
      "Tell us a bit more about your trip: where you are going and when.",
    )
    .max(
      MAX_QUERY_LENGTH,
      `Please keep your request under ${MAX_QUERY_LENGTH} characters.`,
    ),
  // Until auth exists, the caller can name the user; otherwise DEFAULT_USER_ID is used.
  userId: z.uuid().optional(),
  // Which model plans the trip: the default, or one listed in PLANNER_MODELS.
  model: z.string().optional(),
});

interface PlanRequest {
  query: string;
  userId: string;
  model: string;
  tripWindow: TripWindow | null;
  tripDays: number | null;
}

// Validates the body and checks it's a theme park trip request. Sends a 4xx
// and returns null when it's not usable.
async function readRequest(
  req: Request,
  res: Response,
): Promise<PlanRequest | null> {
  const parsed = PlanTripBody.safeParse(req.body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    res.status(400).json({
      error: first?.message ?? "Invalid request",
      code: "invalid_request",
      details: parsed.error.issues,
    });
    return null;
  }
  const userId = parsed.data.userId ?? process.env.DEFAULT_USER_ID;
  if (!userId) {
    res.status(400).json({
      error: "userId is required (or set DEFAULT_USER_ID)",
      code: "invalid_request",
    });
    return null;
  }

  const model = parsed.data.model ?? DEFAULT_MODEL;
  if (!allowedModels().includes(model)) {
    res.status(400).json({
      error: `Unknown model "${model}". See GET /api/models for the ones you can use.`,
      code: "invalid_request",
    });
    return null;
  }

  // Checked before the topic check, which is itself a Claude call.
  if (dailyBudget.exhausted()) {
    res.status(503).json({
      error:
        "Credit Hunter has planned all the trips it can for today. Please come back tomorrow.",
      code: "daily_budget_reached",
    });
    return null;
  }

  let verdict;
  try {
    verdict = await checkTopic(parsed.data.query, {
      requestId: String(req.id),
      onUsage: (usage, model) => dailyBudget.recordApiUsage(model, usage),
    });
  } catch (err) {
    // Fail closed: if we can't check the request, don't run the planner.
    req.log.error({ err, event: "topic_check_failed" }, "topic check failed");
    res.status(503).json({
      error: "We couldn't check your request just now. Please try again.",
      code: "guard_unavailable",
    });
    return null;
  }
  req.log.info(
    {
      event: "topic_check",
      onTopic: verdict.onTopic,
      tripDays: verdict.tripDays,
      month: verdict.month,
    },
    "topic checked",
  );
  if (!verdict.onTopic) {
    res.status(422).json({ error: verdict.reason, code: "off_topic" });
    return null;
  }
  if (verdict.tripDays != null && verdict.tripDays > LIMITS.maxTripDays) {
    res.status(422).json({
      error: `Credit Hunter can plan trips of up to ${LIMITS.maxTripDays} days. Try planning a shorter stretch of your trip.`,
      code: "trip_too_long",
    });
    return null;
  }

  // Work out the trip month in code, so "May" in November is always next May.
  const tripWindow = resolveTripWindow({
    month: verdict.month,
    year: verdict.year,
  });
  return {
    query: parsed.data.query,
    userId,
    model,
    tripWindow,
    tripDays: verdict.tripDays,
  };
}

// Follows one plan: adds its spend to the day's total as it goes (only
// what's new since the last report, so a plan stopped part-way still counts)
// and logs one summary line when it ends, with its cost, tokens and time.
function planTracker(req: Request) {
  const started = Date.now();
  let counted = 0;
  let latest: (PlanUsage & { model: string }) | null = null;
  const base = () => ({
    durationMs: Date.now() - started,
    model: latest?.model ?? null,
    apiCalls: latest?.apiCalls ?? 0,
    inputTokens: latest?.inputTokens ?? 0,
    outputTokens: latest?.outputTokens ?? 0,
    cacheReadTokens: latest?.cacheReadTokens ?? 0,
    cacheWriteTokens: latest?.cacheWriteTokens ?? 0,
    estCostUsd: latest?.estCostUsd ?? null,
    dailySpendUsd: Math.round(dailyBudget.spentUsd() * 10000) / 10000,
  });
  return {
    onUsage(usage: PlanUsage & { model: string }) {
      latest = usage;
      if (usage.estCostUsd == null) return;
      dailyBudget.record(usage.estCostUsd - counted);
      counted = usage.estCostUsd;
    },
    finished(result: PlanResult) {
      req.log.info(
        {
          event: "plan_finished",
          ...base(),
          estCostUsd: result.usage?.estCostUsd ?? null,
          stopReason: result.stopReason,
          limitReached: result.limitReached,
          days: result.itinerary?.days.length ?? 0,
          newCredits: result.itinerary?.totalNewCredits ?? 0,
        },
        "plan finished",
      );
    },
    failed(err: unknown, { cancelled = false } = {}) {
      const fields = {
        event: "plan_failed",
        ...base(),
        code: errorCode(err as Parameters<typeof errorCode>[0]),
      };
      if (cancelled)
        req.log.info({ ...fields, event: "plan_cancelled" }, "plan cancelled");
      else if ((err as { code?: string } | null)?.code === "plan_limit")
        req.log.warn(fields, "plan stopped by a limit");
      else req.log.error({ ...fields, err }, "plan failed");
    },
  };
}

// POST /api/trips/plan  { "query": "I've got 4 days in May..." }
router.post("/plan", async (req, res, next) => {
  const request = await readRequest(req, res);
  if (!request) return;
  const { userId } = request;
  const tracker = planTracker(req);

  try {
    const result = await planTrip(request.query, {
      userId,
      tripWindow: request.tripWindow,
      tripDays: request.tripDays,
      model: request.model,
      requestId: String(req.id),
      onUsage: tracker.onUsage,
    });
    tracker.finished(result);
    res.json(result);
  } catch (err) {
    tracker.failed(err);
    // Already logged with the plan's details.
    if (err instanceof Error) Object.assign(err, { logged: true });
    next(err);
  }
});

// POST /api/trips/plan/stream  same body, answers with server-sent events:
//   thinking {delta}, text {delta}, tool_call {name}, tool_start {name, input},
//   tool_end {name, ok, summary}, done {result}, error {error}
router.post("/plan/stream", async (req, res) => {
  const request = await readRequest(req, res);
  if (!request) return;

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    if (!res.writableEnded)
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Comment lines keep proxies from closing an idle connection.
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);

  // Stop calling Claude if the browser goes away.
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const tracker = planTracker(req);

  try {
    const result = await planTrip(request.query, {
      userId: request.userId,
      tripWindow: request.tripWindow,
      tripDays: request.tripDays,
      model: request.model,
      requestId: String(req.id),
      onUsage: tracker.onUsage,
      onEvent: send,
      signal: controller.signal,
    });
    tracker.finished(result);
    send("done", { result });
  } catch (err) {
    const cancelled = controller.signal.aborted;
    tracker.failed(err, { cancelled });
    if (!cancelled)
      send("error", {
        error: publicErrorMessage(err as Error),
        code: errorCode(err as Error),
      });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

export default router;
