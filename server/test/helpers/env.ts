// Import this first in every test file. It points the app at the test
// database and a fake Claude server before any app module loads.
import { createFakeClaude } from "./fakeClaude.ts";

const source = process.env.DATABASE_URL;
let testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl && source) {
  const u = new URL(source);
  u.pathname = `${u.pathname}_test`;
  testUrl = u.toString();
}
if (!testUrl || !new URL(testUrl).pathname.endsWith("_test")) {
  throw new Error(
    "Tests need a database whose name ends in _test. Run `npm run test:db:setup` first.",
  );
}
process.env.DATABASE_URL = testUrl;

// Everything is set synchronously, before the await below: other modules can
// start loading while this one waits, and they must already see these values
// (above all, never the real API key or the real Claude address).
const fakePort = 41000 + (process.pid % 4000);
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fakePort}`;
process.env.ANTHROPIC_API_KEY = "test-key";
delete process.env.ANTHROPIC_AUTH_TOKEN;
process.env.CLAUDE_MODEL = "claude-sonnet-5-5";
process.env.GUARD_MODEL = "claude-haiku-5-5";
process.env.CLAUDE_PROMPT_CACHE = "true";
process.env.PLAN_RATE_LIMIT = process.env.PLAN_RATE_LIMIT_TEST || "1000";
// The daily spend cap is off unless a test file turns it on.
process.env.DAILY_MAX_COST_USD = process.env.DAILY_MAX_COST_USD_TEST || "0";
process.env.LOG_LEVEL = process.env.LOG_LEVEL_TEST || "silent";
process.env.TRUST_PROXY = process.env.TRUST_PROXY_TEST || "false";
process.env.OSRM_URL = "http://osrm.test";
process.env.DEFAULT_USER_ID = "11111111-1111-4111-8111-111111111111";

// OpenRouter models go to a second fake server of the same kind.
const fakeOpenRouterPort = 45000 + (process.pid % 4000);
process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${fakeOpenRouterPort}/api/v1`;
process.env.OPENROUTER_API_KEY = "test-openrouter-key";
process.env.PLANNER_MODELS = "claude-haiku-5-5,openai/gpt-test";
if (process.env.LANGSMITH_TRACING_TEST) process.env.LANGSMITH_TRACING = "true";
else delete process.env.LANGSMITH_TRACING;
delete process.env.LANGCHAIN_TRACING_V2;

export const fakeClaude = createFakeClaude();
await fakeClaude.start(fakePort);
export const fakeOpenRouter = createFakeClaude();
await fakeOpenRouter.start(fakeOpenRouterPort);
