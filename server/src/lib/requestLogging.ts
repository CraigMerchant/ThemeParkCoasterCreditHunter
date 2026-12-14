// One log line per request, each with a request id. The id comes from the
// caller's X-Request-Id header when it looks safe, otherwise a new UUID, and
// is sent back in the X-Request-Id response header so a user's bug report can
// be matched to the server's logs. Routes log through req.log, which carries
// the same id.
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { pinoHttp } from "pino-http";
import { logger } from "./logger.ts";

const SAFE_ID = /^[\w.-]{1,64}$/;

export function requestId(req: Pick<IncomingMessage, "headers">) {
  const incoming = req.headers["x-request-id"];
  return typeof incoming === "string" && SAFE_ID.test(incoming)
    ? incoming
    : randomUUID();
}

export function requestLogging() {
  return pinoHttp({
    logger,
    genReqId: (req, res) => {
      const id = requestId(req);
      res.setHeader("X-Request-Id", id);
      return id;
    },
    // On every line for this request, including the routes' own req.log lines.
    customProps: (req) => ({ requestId: req.id }),
    // Health checks run every few seconds; don't fill the logs with them.
    autoLogging: { ignore: (req) => req.url === "/health" },
    customLogLevel: (req, res, err) =>
      err || res.statusCode >= 500
        ? "error"
        : res.statusCode >= 400
          ? "warn"
          : "info",
    serializers: {
      req: (req) => ({ method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  });
}
