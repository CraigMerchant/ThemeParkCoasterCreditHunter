import express from "express";
import { errorCode, errorStatus, publicErrorMessage } from "./lib/errors.js";
import tripsRouter from "./routes/trips.js";
import { corsMiddleware } from "./lib/cors.js";
import { trustProxySetting } from "./lib/trustProxy.js";

const app = express();

// So req.ip (and the rate limit) is the visitor, not the host's proxy.
app.set("trust proxy", trustProxySetting());

// Before everything else, so preflight (OPTIONS) requests and error responses
// carry the CORS headers too.
app.use(corsMiddleware());
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok", uptime: process.uptime() });
});

app.use("/api/trips", tripsRouter);

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res
    .status(errorStatus(err))
    .json({ error: publicErrorMessage(err), code: errorCode(err) });
});

export default app;
