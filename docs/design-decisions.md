# Design decisions

Why Credit Hunter is built the way it is, and what it trades away. The [README](../README.md) covers how to run it.

## 1. An agent with tools, not RAG

**Decision.** Claude plans the trip by calling six narrow tools (`get_ride_log`, `find_parks_near`, `get_coasters`, `check_opening`, `get_travel_time`, `save_itinerary`) in a loop, rather than reading retrieved documents.

**Why.** The questions are structured: which coasters in this radius are new for this user, which parks are open on these dates, how long the drive is. SQL answers those exactly, and retrieval over text would answer them approximately. Tools also keep the context small, because the model sees a few dozen rows per step and not the whole database.

**Trade-off.** Each step is a round trip, so a plan takes 30 to 60 seconds. The UI streams progress so the wait is visible, and [example plans](../client/src/examples.js) show results instantly.

## 2. The model plans, code supplies the facts

**Decision.** Anything that has to be right is computed in code, not by the model:

- **Dates.** The topic check only extracts the month and the year. [`resolveTripWindow`](../server/src/lib/dates.ts) turns them into real future dates, so "May" asked in November is next May.
- **Links, coordinates, routes and queue sources** are added after the model finishes ([`enrichItinerary`](../server/src/lib/enrichItinerary.ts)), from database slugs and OSRM.
- **The credit total** is recounted from the listed coasters.
- **The user id** comes from the request, never from the model, so a prompt can't read another user's ride log.

**Why.** Models are good at the trade-offs (one park or two today, which day is quieter) and bad at arithmetic, calendars and URLs. Splitting the work this way removes a whole class of plausible-looking errors.

## 3. A strict output schema

**Decision.** The final plan comes through `save_itinerary`, a strict tool whose input must match a Zod schema. Strict mode guarantees the shape, and Zod still enforces the limits that strict mode can't express (ranges, lengths).

**Why.** The React app renders the plan directly. A free-text answer would need parsing and could break the UI. A failed validation goes back to the model as a tool error, and it fixes the plan.

## 4. Guardrails before the expensive part

Requests pass cheap checks first: a rate limit per visitor, a length check, a daily spend cap, then a Claude Haiku topic check with structured output. The planner only runs if all of them pass.

- **The topic check fails closed.** If it errors, the request is refused (503), not waved through.
- **Every plan has hard limits** on time, model calls and estimated cost. The cost limit never stops the call that saves the plan, so finished work isn't thrown away.
- **The daily cap** protects a public demo link from running up a bill. It's in memory, so it resets on restart and is per instance. That's fine for one Railway instance; more instances would need it in Postgres or Redis.

## 5. Measured with an eval, graded in code

**Decision.** [`npm run eval`](../server/eval/) sends 8 real trip requests through the real pipeline and grades each plan with code checks against the database and the routing service (dates, opening days, that credits are real and new, preferences, drive times). There's no LLM judge.

**Why.** Every check has a correct answer that can be computed, so grading in code is deterministic, free and can't be talked round. The eval also made the default model an easy call: Haiku 5.5 passed 8 of 8 at about $0.008 a plan, 12 times cheaper than Sonnet 5.5 for 5% fewer credits.

## 6. Claude by default, any model through OpenRouter

**Decision.** Claude runs on Anthropic's API with the SDK's tool runner. Any model id with a slash (`openai/gpt-5.2`) runs through OpenRouter with a hand-written OpenAI-compatible tool loop ([`providers/openrouter.ts`](../server/src/agent/providers/openrouter.ts)). Both get the same prompt, tools, limits and progress events, and the API only accepts models listed in `PLANNER_MODELS`.

**Why not LangChain or one abstraction for everything?** The Claude path uses features a lowest-common-denominator layer would hide: prompt caching, adaptive thinking, task budgets and server-side fallbacks. These features are part of why a plan costs under a cent. The OpenRouter loop is about 200 lines and easy to read. The eval runs against any model (`--model openai/gpt-5.2`), so the comparison is measured rather than assumed.

**Trade-off.** Two loops to maintain. The shared parts (prompt, tools, limits, enrichment, result shape) live in [`tripPlanner.ts`](../server/src/agent/tripPlanner.ts), so each loop only handles its own API.

## 7. Observability: structured logs and optional tracing

- **Logs** are JSON lines (pino) with a request id that comes back in the `X-Request-Id` header. Each plan logs one summary line with model, calls, tokens, cost, duration and credits, so "what did yesterday cost?" is a log query.
- **Tracing** goes to LangSmith when `LANGSMITH_TRACING=true`. Each plan is one trace with every model call (messages, reply, tokens, cost) and every tool call (input, result). It uses the `langsmith` SDK directly, without LangChain, and records what the existing loops do. Tracing errors are logged and never fail a plan, and user ids are left out of traces.
- **`/health`** checks the database and reports the day's spend.

## 8. Tests that never spend money

**Decision.** The 181 tests use a local fake Claude server and a fake OpenRouter server that replay scripted replies (streamed or not), a stubbed OSRM, and a real Postgres where every test runs in a transaction that's rolled back. LangSmith tracing is tested against a fake endpoint too.

**Why.** The tests cover the real code paths (SDK streaming, tool loops, SQL) with no credits and no flakiness. The schema lives in [`db/schema.sql`](../server/db/schema.sql), so CI and anyone who clones the repo can run the tests without access to the real data.

## 9. TypeScript without a build step

**Decision.** The server is TypeScript that Node runs directly (type stripping, Node 22.18+). `tsc` only type-checks, in CI and with `npm run typecheck`. App code is strict. Tests are checked more loosely, because fake API replies don't need full annotations.

**Why.** It keeps types without a compile step, source maps or a `dist/` folder to deploy. The code only uses syntax that can be erased (no enums or namespaces), which `erasableSyntaxOnly` enforces.

## What I'd do next

- **Accounts and saved plans**, so the ride log comes from sign-in rather than `DEFAULT_USER_ID`, and plans get shareable links.
- **A shared spend counter** (Postgres or Redis) if the API ever runs on more than one instance.
- **Run the eval in CI on a schedule** against a small budget, to catch prompt or model regressions.
- **Cache tool results** such as opening calendars and drive times, which repeat across plans.
