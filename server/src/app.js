import express from "express";
import { errorCode, errorStatus, publicErrorMessage } from "./lib/errors.js";
import tripsRouter from "./routes/trips.js";

const app = express();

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
