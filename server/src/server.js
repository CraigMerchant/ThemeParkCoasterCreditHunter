import "dotenv/config";
import app from "./app.js";

const PORT = process.env.PORT || 4000;

if (!process.env.ANTHROPIC_API_KEY) {
  console.warn(
    "Warning: ANTHROPIC_API_KEY is not set. /api/trips/plan will fail until you add it to .env.",
  );
}

app.listen(PORT, () => {
  console.log(`Credit Hunter API listening on http://localhost:${PORT}`);
});
