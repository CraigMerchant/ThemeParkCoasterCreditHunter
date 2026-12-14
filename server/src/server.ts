import "dotenv/config";
import app from "./app.ts";
import { logger } from "./lib/logger.ts";

const PORT = process.env.PORT || 4000;

if (!process.env.ANTHROPIC_API_KEY) {
  logger.warn(
    "ANTHROPIC_API_KEY is not set. /api/trips/plan will fail until you add it to .env.",
  );
}

app.listen(PORT, () => {
  logger.info(
    { port: Number(PORT) },
    `Credit Hunter API listening on http://localhost:${PORT}`,
  );
});
