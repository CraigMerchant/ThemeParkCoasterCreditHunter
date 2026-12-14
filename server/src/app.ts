import express, { type ErrorRequestHandler } from "express";
import { errorCode, errorStatus, publicErrorMessage } from "./lib/errors.ts";
import tripsRouter from "./routes/trips.ts";
import { corsMiddleware } from "./lib/cors.ts";
import { trustProxySetting } from "./lib/trustProxy.ts";
import { requestLogging } from "./lib/requestLogging.ts";
import { checkDatabase } from "./lib/health.ts";
import { dailyBudget } from "./lib/dailyBudget.ts";
import { DEFAULT_MODEL, modelList } from "./lib/models.ts";

const app = express();

// So req.ip (and the rate limit) is the visitor, not the host's proxy.
app.set("trust proxy", trustProxySetting());

// Before everything else, so preflight (OPTIONS) requests and error responses
// carry the CORS headers too.
app.use(corsMiddleware());
app.use(requestLogging());
app.use(express.json());

// 200 when the API and its database are up, 503 when the database isn't.
app.get("/health", async (req, res) => {
  const database = await checkDatabase();
  if (!database.ok)
    req.log.error({ err: database.error }, "health check failed");
  res.status(database.ok ? 200 : 503).json({
    status: database.ok ? "ok" : "degraded",
    uptime: process.uptime(),
    version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    checks: { database: database.ok ? "ok" : "error" },
    dailySpend: {
      spentUsd: Math.round(dailyBudget.spentUsd() * 10000) / 10000,
      limitUsd: dailyBudget.limitUsd,
    },
  });
});

// The models a plan request may ask for. Outside the trips router, so it
// doesn't count towards the planning rate limit.
app.get("/api/models", (req, res) => {
  res.json({ default: DEFAULT_MODEL, models: modelList() });
});

app.use("/api/trips", tripsRouter);

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Express knows a handler is for errors by its four arguments, so keep `_next`.
const handleError: ErrorRequestHandler = (err, req, res, _next) => {
  if (!err.logged) req.log.error({ err }, "request failed");
  res
    .status(errorStatus(err))
    .json({ error: publicErrorMessage(err), code: errorCode(err) });
};
app.use(handleError);

export default app;
