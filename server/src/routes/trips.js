import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { planTrip } from "../agent/tripPlanner.js";
import { checkTopic } from "../agent/topicGuard.js";
import { errorCode, publicErrorMessage } from "../lib/errors.js";
import { LIMITS } from "../agent/limits.js";
import { resolveTripWindow } from "../lib/dates.js";
import { dailyBudget } from "../lib/dailyBudget.js";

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
});

// Validates the body and checks it's a theme park trip request. Sends a 4xx
// and returns null when it's not usable.
async function readRequest(req, res) {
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
      onUsage: (usage, model) => dailyBudget.recordApiUsage(model, usage),
    });
  } catch (err) {
    // Fail closed: if we can't check the request, don't run the planner.
    console.error(err);
    res.status(503).json({
      error: "We couldn't check your request just now. Please try again.",
      code: "guard_unavailable",
    });
    return null;
  }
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
    tripWindow,
    tripDays: verdict.tripDays,
  };
}

// The planner reports its running total after each Claude call; add only
// what's new to the day's spend, so a plan stopped part-way still counts.
function trackSpend() {
  let counted = 0;
  return (usage) => {
    if (usage.estCostUsd == null) return;
    dailyBudget.record(usage.estCostUsd - counted);
    counted = usage.estCostUsd;
  };
}

// POST /api/trips/plan  { "query": "I've got 4 days in May..." }
router.post("/plan", async (req, res, next) => {
  const request = await readRequest(req, res);
  if (!request) return;
  const { userId } = request;

  try {
    const result = await planTrip(request.query, {
      userId,
      tripWindow: request.tripWindow,
      tripDays: request.tripDays,
      onUsage: trackSpend(),
    });
    res.json(result);
  } catch (err) {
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

  const send = (event, data) => {
    if (!res.writableEnded)
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Comment lines keep proxies from closing an idle connection.
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);

  // Stop calling Claude if the browser goes away.
  const controller = new AbortController();
  res.on("close", () => controller.abort());

  try {
    const result = await planTrip(request.query, {
      userId: request.userId,
      tripWindow: request.tripWindow,
      tripDays: request.tripDays,
      onUsage: trackSpend(),
      onEvent: send,
      signal: controller.signal,
    });
    send("done", { result });
  } catch (err) {
    if (!controller.signal.aborted) {
      console.error(err);
      send("error", { error: publicErrorMessage(err), code: errorCode(err) });
    }
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

export default router;
