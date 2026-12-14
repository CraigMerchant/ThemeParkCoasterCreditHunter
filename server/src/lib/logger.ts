// Structured JSON logs (pino). Each line is one JSON object, so a log service
// (Railway's log explorer, Datadog, Loki...) can filter by field, such as
// every plan over $0.05 or every request with one requestId.
//
// LOG_LEVEL sets the level (default info; tests default to silent).
// LOG_PRETTY=true prints readable lines instead; it's on by default when
// running in a terminal outside production.
import pino from "pino";

const pretty =
  process.env.LOG_PRETTY != null
    ? process.env.LOG_PRETTY === "true"
    : process.env.NODE_ENV !== "production" && Boolean(process.stdout.isTTY);

// Where JSON lines go: stdout, unless a test swaps write() to capture them.
export const logSink = {
  write: (line: string): unknown => process.stdout.write(line),
};

export const logger = pino(
  {
    level: process.env.LOG_LEVEL || "info",
    base: { service: "credit-hunter-api" },
    // Never log credentials, even if a header turns up in an error.
    redact: [
      "req.headers.authorization",
      "req.headers.cookie",
      'req.headers["x-api-key"]',
    ],
    ...(pretty && {
      transport: {
        target: "pino-pretty",
        options: { ignore: "pid,hostname,service" },
      },
    }),
  },
  pretty ? undefined : { write: (line: string) => logSink.write(line) },
);
