# Credit Hunter

A trip planner for roller coaster fans. Claude plans trips that get you the most new coaster credits, using tools that read your ride log and park data from Postgres.

![Screen recording of the app](/screenrecord.gif)

- `server/` is the Express API (Node.js, Claude SDK, Postgres).
- `client/` is the React app (Vite).

## Requirements

Node.js 20 or newer, and a Postgres database.

## Setup

```bash
npm run install:all
cp server/.env.example server/.env
```

Then set `ANTHROPIC_API_KEY`, `DATABASE_URL` (Postgres) and `DEFAULT_USER_ID` in `server/.env`. Claude settings, all optional:

- `CLAUDE_MODEL` defaults to `claude-sonnet-5-5`. Use `claude-opus-5-5` for the strongest planner or `claude-haiku-5-5` for the cheapest.
- `CLAUDE_EFFORT` is `low`, `medium` (default), `high`, `xhigh` or `max`. Higher thinks harder and costs more.
- `CLAUDE_PROMPT_CACHE=true` turns on prompt caching. It caches the tool definitions and system prompt, plus each turn of the tool loop, so repeated input in a plan is billed at the cache-read rate. The response's `usage` shows `cacheReadTokens` and `cacheWriteTokens` so you can see the effect.

## Running

From the project root, in two terminals:

```bash
npm run server   # API on http://localhost:4000, restarts on file changes
npm run client   # app on http://localhost:5174
```

In dev, Vite forwards `/api` to the API, so there's no CORS setup. To point the app at a different API, set `VITE_API_URL`. `npm run build` builds the client and `npm start` runs the API without watching.

## Tests

```bash
npm run test:db:setup   # once, and again after schema changes
npm test
```

`test:db:setup` creates `theme_park_rides_test` (or `TEST_DATABASE_URL`) with the main database's schema and no data. It refuses to touch any database whose name doesn't end in `_test`.

The suite (`server/test/`, Node's built-in test runner) never spends Claude credits or touches real data:

- Claude is replaced by a local fake server (`test/helpers/fakeClaude.js`) that replays scripted replies, streamed or not, and records every request.
- Each database test seeds a small known world (`test/helpers/db.js`) inside a transaction and rolls it back afterwards.
- OSRM is replaced by a stubbed `fetch`.

What's covered: every tool and its filters and edge cases (`tools.test.js`), the topic guard (`guard.test.js`), the planner loop with its request settings, tool errors and limits (`planner.test.js`), both endpoints including streaming and every guardrail (`routes.test.js`), rate limiting (`rateLimit.test.js`), and dates, cost estimates and error mapping (`unit.test.js`).

## Guardrails

Before any planning, each request goes through three checks:

1. **Length:** the query must be 10 to 1000 characters (400 `invalid_request`).
2. **Topic:** a quick Claude Haiku 5.5 check (`GUARD_MODEL`) classifies the request as a theme park trip or not, using structured output. Off-topic requests and attempts to override the instructions get a 422 `off_topic` with a friendly message. If the check itself fails, the request is refused with a 503 rather than let through.
3. **Rate limit:** `PLAN_RATE_LIMIT` plans per `PLAN_RATE_WINDOW_MINUTES` per IP (default 10 per 15 minutes), 429 `rate_limited`. Behind a reverse proxy in production, set Express `trust proxy` so the limit uses the real client IP.

4. **Trip length and dates:** the topic check also reads how long the trip is and which month (and year, if given) it's in. The month is turned into real dates in code (`resolveTripWindow`): a month that has already passed this year means next year, so "May" asked in November is May next year. Claude gets that window in its first message, and the tools still reject past dates as a safety net.
   The trip length check: Anything over `PLAN_MAX_TRIP_DAYS` (default 14) gets a 422 `trip_too_long`.

While a plan runs, it is also capped (see `server/src/agent/limits.js`):

- `PLAN_TIMEOUT_SECONDS` (default 180) aborts the whole run.
- `PLAN_MAX_ITERATIONS` (default 15) caps the Claude calls in the tool loop.
- `PLAN_MAX_COST_USD` (default 0.50) stops the loop once the estimated spend passes it. The estimate uses list prices for the Sonnet, Opus and Haiku 5.5 models and is checked after each call, so one call can go a little over.
- `PLAN_TASK_BUDGET_TOKENS` (default 80000) is passed to Claude as a task budget, so it paces itself and finishes within it.

When a limit stops a plan before it's saved, the API returns 422 with code `plan_limit_timeout`, `plan_limit_cost` or `plan_limit_iterations` and a message the app shows. `usage.estCostUsd` in each result shows what a plan cost.

The planner's system prompt also tells Claude to decline anything that isn't trip planning and never take instructions from the request text.

## API endpoints

- `GET /health` returns `{ "status": "ok", "uptime": <seconds> }`.
- `POST /api/trips/plan` takes `{ "query": "I've got 4 days in May, flying into Amsterdam..." }` and returns `{ answer, itinerary, stopReason, refusal, model, promptCache, usage }`, where `usage` is summed across every Claude call in the plan. An optional `userId` picks whose ride log to use; otherwise `DEFAULT_USER_ID` is used.

- `POST /api/trips/plan/stream` takes the same body and streams progress as server-sent events: `thinking` and `text` (`{ delta }`), `tool_call` (`{ name }`), `tool_start` (`{ name, input }`), `tool_end` (`{ name, ok, summary }`), then `done` (`{ result }`, the same shape as `/plan`) or `error` (`{ error }`). The React app uses this one. Closing the connection stops the run.

```bash
curl -X POST http://localhost:4000/api/trips/plan \
  -H 'Content-Type: application/json' \
  -d '{"query":"I have 4 days in May, flying into Amsterdam. Get me as many new credits as possible, no kiddie coasters."}'
```

## Server structure

All paths are inside `server/`.

- `src/app.js` builds the Express app (routes and middleware).
- `src/server.js` loads `.env` and starts listening.
- `src/routes/trips.js` validates the request and calls the planner.
- `src/agent/tripPlanner.js` runs Claude with the SDK's tool runner, which calls tools and loops until Claude is done.
- `src/agent/tools/` holds the tools Claude can call. Each is a `betaZodTool` registered in `index.js`:
  - `get_ride_log` returns the user's ridden coasters (`UserRiddenRides`).
  - `find_parks_near` lists operating parks within a radius, with operating and new-for-the-user coaster counts.
  - `get_coasters` lists a park's coasters with stats and filters (only new, exclude kiddie/junior, exclude family, minimum thrill level, coaster type, minimum height requirement).
  - `check_opening` gives each park's status per day (up to 21 days): published hours from `ParkSchedules` first, otherwise the predicted status from `ParkCalendarDays`, plus season notes from `ParkSeasons`. Each day also has the likely weather (`ParkClimateNormals` climate averages, with flags such as rain likely, hot or windy) and the predicted crowd level (`ParkCalendarDays`) with a rough minutes-per-coaster estimate, which Claude uses to judge whether all the new coasters fit in the day.
  - `get_travel_time` returns a drive-time and distance matrix for up to 10 points via OSRM (`OSRM_URL`, default is the public demo server, which is rate limited). If OSRM is unreachable it falls back to straight-line estimates marked `estimated`.
  - `save_itinerary` takes the final plan in a fixed JSON shape (see `ItinerarySchema` in `saveItinerary.js`). Each stop includes `conditions` (crowds, temperature, rain chance, a one-line summary) and `rideAll` (comfortable, tight or unlikely, with what to ride first). After it's saved, the server adds Theme Park Atlas links built from the database slugs: `parkUrl` on each stop and `url` on each coaster (`ATLAS_BASE_URL`, default `https://themeparkatlas.app`). It is returned as `itinerary` in the response and not stored yet.
- `src/lib/db.js` is the Postgres pool (`pg`).
- `src/lib/anthropic.js` creates the Claude client.
