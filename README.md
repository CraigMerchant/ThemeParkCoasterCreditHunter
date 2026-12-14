# Credit Hunter

[![CI](https://github.com/CraigMerchant/ThemeParkCoasterCreditHunter/actions/workflows/ci.yml/badge.svg)](https://github.com/CraigMerchant/ThemeParkCoasterCreditHunter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**An AI trip planner for roller coaster fans.** Tell it "4 days in May from Amsterdam, no kiddie coasters" and Claude plans the trip that gets you the most coasters you haven't ridden yet, using real park, opening-hours, weather, crowd and queue-time data.

**Live demo: [hunter.themeparkatlas.app](https://hunter.themeparkatlas.app)**

![Screen recording of the app](./docs/demo.gif)

**Built with** TypeScript, Node.js, Express 5, the Claude API (tool use, streaming, prompt caching), OpenRouter, LangSmith, Postgres, Zod, pino, React 19, Vite, Leaflet and OSRM, with GitHub Actions for CI. The API runs on Railway and the app on Netlify.

## What's interesting here

- **An agent with real tools, not a chatbot.** Claude works the problem in a tool loop: it reads your ride log, finds parks in range, filters coasters, checks opening days, weather and crowds, works out drive times, then saves a plan in a strict JSON schema ([`tripPlanner.ts`](server/src/agent/tripPlanner.ts), [`tools/`](server/src/agent/tools/)).
- **Facts come from code, not the model.** Dates are resolved in code ("May" asked in November means next May), and links, coordinates, routes and queue estimates are added after Claude is done, so the model can't invent them.
- **Guardrails and cost control.** Rate limiting per visitor, a cheap Haiku topic check that fails closed, a trip-length limit, per-plan caps on time, calls and spend, and a daily spend cap for the whole API.
- **Claude by default, any model through OpenRouter.** Model ids with a slash (`openai/gpt-5.2`) run through OpenRouter in their own OpenAI-compatible tool loop, with the same tools and limits. The app has a model picker, and the API only allows the models you list.
- **Observable.** JSON logs with request ids and a cost line per plan, a `/health` check, and optional LangSmith tracing of every model and tool call.
- **Measured, not guessed.** An [eval](#eval-opt-in-spends-real-credits) runs 8 real trip requests and grades every plan in code against the database and the routing service. Haiku 5.5 passed 8/8 at about $0.008 a plan, 12 times cheaper than Sonnet for 5% fewer credits, which is why Haiku is the default.
- **Tested without spending a cent.** 181 tests run against local fake Claude and OpenRouter servers and a throwaway Postgres, with every database test in a rolled-back transaction. CI runs them on every push.
- **A streaming UI.** Progress streams over server-sent events while Claude works (each tool step and a summary of its reasoning), then the itinerary and a day-by-day map. [Example plans](https://hunter.themeparkatlas.app/?example=amsterdam-may) open instantly with no model call.

The reasoning behind these choices, and what they trade away, is in [docs/design-decisions.md](docs/design-decisions.md).

## Quick start

You need Node.js 22.18 or newer, Docker (or your own Postgres) and an [Anthropic API key](https://console.anthropic.com).

```bash
npm run install:all
docker compose up -d                  # Postgres on port 5433 with the schema and demo data
cp server/.env.example server/.env
```

In `server/.env`, set `ANTHROPIC_API_KEY` and:

```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/credit_hunter
DEFAULT_USER_ID=00000000-0000-4000-8000-000000000001   # the demo ride log
```

The server is TypeScript that Node runs directly, so there's no build step (`npm run typecheck` checks the types).

Then `npm run server` and `npm run client` in two terminals, and open http://localhost:5174. The demo data ([`server/db/seed.sql`](server/db/seed.sql)) covers six parks in the Netherlands, Belgium and Germany, so try a trip from Amsterdam. To run the tests without an API key, see [Tests](#tests).

## How it works

A request goes from the app through the API's checks, then to Claude, which calls the skills (tools) until the plan is saved. Progress streams back to the app as it happens. The same diagram is in [`docs/flow.png`](docs/flow.png) and [`docs/flow.svg`](docs/flow.svg); its source is [`docs/flow.mmd`](docs/flow.mmd).

```mermaid
flowchart TD
    user(["You type a trip<br/>'4 days in May from Amsterdam, no kiddie coasters'"])

    subgraph CLIENT["1 · React app (client/)"]
        form["Query form<br/>10–1000 characters"]
    end

    subgraph CHECKS["2 · API checks before any planning (server/src/routes/trips.ts)"]
        rate["Rate limit<br/>10 plans per 15 min per IP"]
        length["Length<br/>10–1000 characters"]
        guard["Topic, trip length and month<br/>Claude Haiku 5.5, structured output"]
        window["Dates worked out in code<br/>'May' asked in November → May 2027"]
    end

    rejected["Friendly error in the app<br/>429 · 400 · 422 off topic or over 14 days · 503"]

    subgraph PLANNER["3 · Planner (server/src/agent/tripPlanner.ts)"]
        claude["Claude tool loop (Haiku 5.5 by default)<br/>cached prompt + today's date + trip window<br/><i>stops at 3 min · 15 calls · $0.50</i>"]
    end

    subgraph SKILLS["4 · Skills Claude can call (server/src/agent/tools/)"]
        direction LR
        t1["get_ride_log<br/>what you've ridden"]
        t2["find_parks_near<br/>parks in range"]
        t3["get_coasters<br/>filters + queue history"]
        t4["check_opening<br/>hours, weather, crowds"]
        t5["get_travel_time<br/>drive times"]
        t6["save_itinerary<br/>the final plan"]
    end

    subgraph DATA["Data"]
        direction LR
        pg[("Postgres<br/>ride log, parks, coasters, calendars,<br/>climate, queue history")]
        osrm[("OSRM<br/>roads and drive times")]
    end

    enrich["5 · Facts added in code<br/>Atlas links, coordinates, queue source, driving routes"]

    subgraph UI["6 · Back in the React app"]
        direction LR
        progress["Live progress panel<br/>each step + Claude's reasoning"]
        result["Itinerary<br/>crowds, weather, queue times,<br/>'can I ride them all?'"]
        map["Map<br/>pins and routes per day"]
    end

    anthropic[["Claude API<br/>(Anthropic)"]]
    atlas[["themeparkatlas.app<br/>park and ride pages"]]
    osm[["OpenStreetMap<br/>map tiles"]]

    user --> form
    form -- "POST /api/trips/plan/stream" --> rate
    rate --> length --> guard --> window
    rate -. "fails" .-> rejected
    length -. "fails" .-> rejected
    guard -. "fails" .-> rejected
    guard <--> anthropic
    window --> claude
    claude <--> anthropic
    claude -- "tool calls" --> SKILLS
    t1 & t2 & t3 & t4 --> pg
    t5 --> osrm
    t6 --> enrich
    enrich --> pg
    enrich --> osrm
    claude -. "streamed as it works" .-> progress
    enrich -- "finished plan" --> result
    result --> map
    map --> osm
    result -- "links open in a new tab" --> atlas

    classDef client fill:#e9f0e9,stroke:#24634f,color:#17342f
    classDef box fill:#fffffc,stroke:#71807a,color:#17342f
    classDef check fill:#fbf6ec,stroke:#b0783b,color:#17342f
    classDef skill fill:#fffdf7,stroke:#b0783b,color:#17342f
    classDef data fill:#f4f6f0,stroke:#71807a,color:#17342f
    classDef ext fill:#17342f,stroke:#17342f,color:#fffdf7
    classDef bad fill:#fbf3f0,stroke:#a13e35,color:#a13e35
    class user,form,progress,result,map client
    class window,claude,enrich box
    class rate,length,guard check
    class t1,t2,t3,t4,t5,t6 skill
    class pg,osrm data
    class anthropic,atlas,osm ext
    class rejected bad
```

1. **React app:** you describe the trip.
2. **API checks:** rate limit, length, then a quick Claude Haiku 5.5 check that the request is a park trip, how long it is and which month. Code turns the month into real future dates. Anything that fails gets a friendly error and the planner is never called.
3. **Planner:** Claude (Haiku 5.5 by default, or whichever `CLAUDE_MODEL` names) works out the trip in a loop, within the time, call and cost limits.
4. **Skills:** each call reads Postgres (ride log, parks, coasters, calendars, weather, queue history) or OSRM (drive times).
5. **Facts added in code:** once the plan is saved, the server adds the Atlas links, park coordinates, queue sources and driving routes.
6. **Back in the app:** progress shows live while Claude works; then the itinerary, the map and the Atlas links.

## Requirements

Node.js 22.18 or newer, and a Postgres database: `docker compose up -d` starts one with the schema ([`server/db/schema.sql`](server/db/schema.sql)) and demo data (see [Quick start](#quick-start)).

## Setup

```bash
npm run install:all
cp server/.env.example server/.env
```

Then set `ANTHROPIC_API_KEY`, `DATABASE_URL` (Postgres) and `DEFAULT_USER_ID` in `server/.env`. Everything else is optional and listed in `server/.env.example`. The Claude settings are:

- `CLAUDE_MODEL` defaults to `claude-haiku-5-5`, the cheapest. Use `claude-sonnet-5-5` for a stronger planner or `claude-opus-5-5` for the strongest. On Sonnet and Opus a refused request is retried on a fallback model (server-side fallbacks); Haiku 5.5 doesn't have that, so a refusal there comes back as `refusal` in the result.
- `CLAUDE_EFFORT` is `low`, `medium` (default), `high`, `xhigh` or `max`. Higher thinks harder and costs more.
- `CLAUDE_PROMPT_CACHE=true` turns on prompt caching (off unless set; `.env.example` turns it on). It caches the tool definitions and system prompt, plus each turn of the tool loop, so repeated input in a plan is billed at the cache-read rate. The response's `usage` shows `cacheReadTokens` and `cacheWriteTokens` so you can see the effect.
- `GUARD_MODEL` is the model for the topic check (default `claude-haiku-5-5`). The topic check always runs on Claude.

### Other models (OpenRouter)

Any model on [OpenRouter](https://openrouter.ai/models) can plan trips. OpenRouter ids have a slash, such as `openai/gpt-5.2`; Claude ids don't. Set:

- `OPENROUTER_API_KEY`, from openrouter.ai.
- `PLANNER_MODELS`, the extra models a request may pick, comma-separated: for example `claude-sonnet-5-5,openai/gpt-5.2`. The default (`CLAUDE_MODEL`) is always allowed, and nothing else is, so visitors can't pick an expensive model. With more than one model, the app shows a model picker.

`CLAUDE_MODEL` can be an OpenRouter id too, to make it the default. OpenRouter models get the same prompt, tools and limits as Claude. Their cost comes from OpenRouter's usage accounting. They don't get the Claude-only features (prompt caching, adaptive thinking, task budgets, server-side fallbacks).

### Logs and tracing

- Logs are JSON lines ([pino](https://getpino.io)), readable in a terminal (`LOG_PRETTY=true`, the default in a terminal outside production). `LOG_LEVEL` sets the level. Every request gets an id, sent back as `X-Request-Id`, and each plan logs one `plan_finished` (or `plan_failed`) line with its model, calls, tokens, cost, time and credits.
- For [LangSmith](https://smith.langchain.com) tracing, set `LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY` and optionally `LANGSMITH_PROJECT`. Each plan becomes a trace with the topic check, every model call (messages, reply, tokens, cost) and every tool call (input and result). User ids are left out. Tracing is off unless set, and a tracing failure never stops a plan.

### Example plans

The app has four saved plans that open instantly, with no model call and no cost: real plans from the eval run on 30 November 2026, kept in [`client/src/examples/examples.json`](client/src/examples/examples.json). They're linked under the form, and each has its own shareable link:

- `?example=amsterdam-may`
- `?example=orlando-thrills`
- `?example=socal-october`
- `?example=tokyo-2-days`

The example banner has a "Copy link" button. To add one, copy a passing case's itinerary from an eval results file into `examples.json`.

### All settings

Every setting goes in `server/.env` (or the host's environment variables), and `server/.env.example` lists them all. Only the first three are required.

| Setting | Default | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | (required) | Claude API key, for the planner and the topic check |
| `DATABASE_URL` | (required) | Postgres connection string |
| `DEFAULT_USER_ID` | (required) | Whose ride log to plan against when a request doesn't send `userId` |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | The default planner model, a Claude id or an OpenRouter id |
| `CLAUDE_EFFORT` | `medium` | Claude's effort: `low`, `medium`, `high`, `xhigh` or `max` |
| `CLAUDE_PROMPT_CACHE` | off | `true` turns on prompt caching |
| `GUARD_MODEL` | `claude-haiku-5-5` | The topic check's model |
| `OPENROUTER_API_KEY` | none | Needed for OpenRouter models ([Other models](#other-models-openrouter)) |
| `PLANNER_MODELS` | none | Extra models a request may pick, comma-separated |
| `PLAN_RATE_LIMIT`, `PLAN_RATE_WINDOW_MINUTES` | 10 per 15 | Plans per visitor IP per window |
| `TRUST_PROXY` | 1 hop on Railway, else off | Proxies in front of the API, so the rate limit sees real IPs |
| `DAILY_MAX_COST_USD` | `2` | Estimated model spend per UTC day across all visitors; `0` turns it off |
| `PLAN_TIMEOUT_SECONDS` | `180` | Time limit per plan |
| `PLAN_MAX_ITERATIONS` | `15` | Model calls per plan |
| `PLAN_MAX_COST_USD` | `0.50` | Estimated spend per plan |
| `PLAN_TASK_BUDGET_TOKENS` | `80000` | Token budget Claude is told about |
| `PLAN_MAX_TRIP_DAYS` | `14` | Longest trip it will plan |
| `LOG_LEVEL`, `LOG_PRETTY` | `info`, on in a terminal | Log level, and readable lines instead of JSON |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT` | off | LangSmith tracing ([Logs and tracing](#logs-and-tracing)) |
| `CORS_ORIGINS` | none | More browser origins allowed to call the API |
| `OSRM_URL` | public OSRM demo | Routing server for drive times and map routes |
| `ATLAS_BASE_URL` | `https://themeparkatlas.app` | Base for park and ride links |
| `TEST_DATABASE_URL` | `DATABASE_URL` + `_test` | The test database |
| `EVAL_USER_ID` | `DEFAULT_USER_ID` | Whose ride log the eval uses |
| `PORT` | `4000` | API port |

The client has one setting, `VITE_API_URL` (see [Deploying](#deploying)).

## Running

From the project root, in two terminals:

```bash
npm run server   # API on http://localhost:4000, restarts on file changes
npm run client   # app on http://localhost:5174
```

The app calls the API at `VITE_API_URL`, or `http://localhost:4000` when that isn't set. `npm run build` builds the client and `npm start` runs the API without watching.

## Deploying

- **API:** runs on [Railway](https://railway.com), which deploys each push to `main` with `npm start`. Set the same variables as `server/.env` in the service's settings. It needs Node.js 22.18 or newer, which `engines` in `package.json` asks for, because Node runs the TypeScript directly.
- **Client:** runs on Netlify. Set `VITE_API_URL` to the deployed API's address, with no trailing slash, for example `https://api.example.com`. Vite bakes it in at build time, so on Netlify add it under Site configuration → Environment variables and redeploy. See `client/.env.example`.
- **API (CORS):** the API accepts browser requests from any `localhost` port (and `127.0.0.1`), `https://coastercredithunter.netlify.app` and `https://hunter.themeparkatlas.app`. To allow more, such as a Netlify deploy preview, add them comma-separated in `CORS_ORIGINS` in `server/.env`. Requests from other sites get no CORS headers, so the browser blocks them. Requests without an `Origin`, like `curl` or health checks, aren't affected.
- **Search engines:** the client is kept out of search results for now, in two ways:
  - a `<meta name="robots" content="noindex, nofollow">` tag in `client/index.html`;
  - an `X-Robots-Tag: noindex, nofollow` header on every page from `client/public/_headers`, which Netlify reads.

  `client/public/robots.txt` deliberately allows crawling, because a crawler blocked by robots.txt never sees the noindex and can still list the bare URL. To go public, delete the meta tag and `_headers`.
- **Proxies:** the rate limit needs each visitor's real IP, not the host's proxy. On Railway the API trusts one proxy hop automatically. Behind any other proxy, set `TRUST_PROXY` to the number of proxies in front of the API (see `src/lib/trustProxy.ts`).
- **Spend:** `DAILY_MAX_COST_USD` (default $2) caps what all visitors together can spend on Claude in a day (see Guardrails).

The app streams progress while it plans (each tool step, plus a summary of Claude's reasoning) and has a Cancel button. In the finished plan, park and coaster names link to their Theme Park Atlas pages, and a map (Leaflet with OpenStreetMap tiles) shows each day's parks as numbered pins in a colour per day, with the day's driving route. Dashed grey lines are the moves between days; a dashed coloured line means no road route was available. Each park says whether its queue times come from recorded waits or the crowd-level guess, and coasters with recorded waits show their typical wait.

## Tests

```bash
npm run test:db:setup   # once, and again after schema changes
npm test
```

The tests need a Postgres server but no API key and no data. With `docker compose up -d` running, `server/.env` only needs:

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/credit_hunter_test
```

`test:db:setup` creates that database (or `DATABASE_URL`'s name + `_test`) from [`server/db/schema.sql`](server/db/schema.sql), with no data. It refuses to touch any database whose name doesn't end in `_test`. To test against your real database's schema instead, run `npm run test:db:setup -- --from-database`, which copies `DATABASE_URL`'s schema with `pg_dump` (needs `pg_dump` and `psql` on your path).

[CI](.github/workflows/ci.yml) runs the same suite on every push and pull request, against a Postgres service, plus Prettier, the client's lint and a production build.

The suite (`server/test/`, Node's built-in test runner) never spends Claude credits or touches real data:

- Claude and OpenRouter are replaced by local fake servers (`test/helpers/fakeClaude.ts`, `test/helpers/fakeOpenRouter.ts`) that replay scripted replies, streamed or not, and record every request.
- Each database test seeds a small known world (`test/helpers/db.ts`) inside a transaction and rolls it back afterwards.
- OSRM is replaced by a stubbed `fetch`.

What's covered:

- `tools.test.ts`: every tool, with its filters and edge cases.
- `atlasLinks.test.ts`: the Theme Park Atlas links.
- `enrichItinerary.test.ts`: coordinates, routes, queue sources and the queue-time maths.
- `guard.test.ts`: the topic guard.
- `planner.test.ts`: the planner loop, its request settings, tool errors and the spending limits.
- `routes.test.ts`: both endpoints, including streaming and every guardrail.
- `openrouter.test.ts`: the OpenRouter tool loop (streamed and not), its limits and errors, and picking a model through the API.
- `observability.test.ts`: request ids, the log lines for each plan and `/health`.
- `tracing.test.ts`: LangSmith traces, sent to a fake LangSmith endpoint.
- `rateLimit.test.ts`: rate limiting.
- `trustProxy.test.ts`: the proxy setting, and that visitors behind the same proxy get their own rate limit.
- `dailyBudget.test.ts`: the daily spend cap, including plans stopped part-way and the reset at midnight UTC.
- `cors.test.ts`: allowed and blocked origins, preflight and response headers.
- `unit.test.ts`: date handling, cost estimates and error mapping.
- `evalGraders.test.ts`: the eval's checks, run against fixtures.

`npm test` also runs the client's tests (`client/src/*.test.js`), which check the example plans and that the reasoning snippet is cut at a sentence or word boundary.

## Eval (opt-in, spends real credits)

```bash
npm run eval -- --dry-run                         # list the cases, no Claude calls
npm run eval -- --case amsterdam-may              # one case
npm run eval -- --model claude-sonnet-5-5          # plan with a different model
npm run eval -- --model openai/gpt-5.2             # or any OpenRouter model
npm run eval                                      # all 8 cases
```

`npm run eval` sends real trip requests (`server/eval/cases.ts`) through the real topic check and planner, using your `server/.env` settings and the `DEFAULT_USER_ID` ride log (or `EVAL_USER_ID`). It never runs as part of `npm test`. Each plan is still capped by `PLAN_MAX_COST_USD`, so a full run of 8 cases costs at most 8 times that cap. On Sonnet 5.5 a plan costs about $0.20, so roughly $1.50 to $2 for all 8. Haiku 5.5's token prices are a twentieth of Sonnet's, so a Haiku run should cost cents. Use `--model` to compare models, and the results file name includes the model.

Each itinerary is checked in code (`server/eval/graders.ts`) against the database and the routing service, with no model grading:

- `plan_shape`: a plan was saved, with parks in it and no more days than asked for.
- `dates`: every day is in the future, inside the month asked for, and not repeated.
- `parks_open`: each park is open or likely open on its day. Days with no opening data are noted but don't fail.
- `credits_new`: every coaster exists, is an operating roller coaster at that stop's park, isn't in the ride log and isn't listed twice, and `totalNewCredits` matches.
- `preferences`: no kiddie or family coasters, and nothing below the minimum thrill level, when the case asks for that.
- `drive_times`: drives between parks on the same day stay within 120 minutes, and moves between days within 240 (per-case `maxLegMinutes` and `maxMoveMinutes`).

It prints PASS or FAIL per case with the problems found, a per-check tally, the pass rate, the credits planned (so models can be compared on how good the plans are, not only whether they pass) and the cost (total and per plan). It exits non-zero if any case fails, and saves full details, including each itinerary, to `server/eval/results/` (gitignored).

### Results so far (30 November 2026)

| | Haiku 5.5 | Sonnet 5.5 |
| --- | --: | --: |
| Cases passed | 8/8 | 8/8 |
| New credits planned | 136 | 143 |
| Average time per plan | 45s | 32s |
| Average Claude calls per plan | 5.1 | 4.8 |
| Cost for all 8 | $0.067 | $0.837 |
| Cost per plan | $0.0084 | $0.1047 |
| Cost per new credit | $0.0005 | $0.0059 |

| Trip | Haiku 5.5 | Credits | Time | Calls | Cost | Sonnet 5.5 | Credits | Time | Calls | Cost |
| --- | :-: | --: | --: | --: | --: | :-: | --: | --: | --: | --: |
| `amsterdam-may` | ✅ | 24 | 52s | 6 | $0.011 | ✅ | 29 | 38s | 5 | $0.163 |
| `orlando-thrills` | ✅ | 14 | 44s | 5 | $0.008 | ✅ | 16 | 42s | 6 | $0.157 |
| `london-day-trip` | ✅* | 10 | 24s | 4 | $0.005 | ✅ | 7 | 24s | 5 | $0.055 |
| `paris-3-days` | ✅ | 17 | 69s | 6 | $0.012 | ✅* | 17 | 28s | 4 | $0.099 |
| `tokyo-2-days` | ✅ | 9 | 37s | 4 | $0.008 | ✅ | 11 | 25s | 4 | $0.068 |
| `ohio-week` | ✅ | 25 | 42s | 5 | $0.008 | ✅ | 25 | 32s | 4 | $0.092 |
| `copenhagen-weekend` | ✅ | 9 | 33s | 5 | $0.006 | ✅ | 9 | 23s | 5 | $0.072 |
| `socal-october` | ✅ | 28 | 57s | 6 | $0.010 | ✅ | 29 | 40s | 5 | $0.130 |
| **Total** | **8/8** | **136** | **358s** | **41** | **$0.067** | **8/8** | **143** | **252s** | **38** | **$0.837** |

Time, calls and cost are per plan and include the topic check. Cost is the estimate from list prices.

Where these numbers come from (all in `server/eval/results/`):

- Most rows are from the first full run of each model (`2026-11-30T15-48` for Haiku, `2026-11-30T15-56` for Sonnet). They are re-graded with the current checks. Two fixes changed those grades: credit totals now come from the listed coasters, and the Ohio move limit is now 5 hours.
- Rows marked `*` were re-run after the trip-length and overnight-move fixes (`2026-11-30T16-02`). The first runs of those trips failed: Haiku planned London as 2 days, and Sonnet day-tripped to Walibi Belgium from Paris.

Sonnet plans about 5% more credits and runs about 30% faster, at roughly 12 times the cost. Re-run `npm run eval` for both models after changing the prompt or tools, and update this table.

## Guardrails

Before any planning, each request goes through five checks, in this order:

1. **Rate limit:** `PLAN_RATE_LIMIT` plans per `PLAN_RATE_WINDOW_MINUTES` per IP (default 10 per 15 minutes), or a 429 `rate_limited`. Behind a proxy the limit uses the visitor's IP from `X-Forwarded-For`: automatic on Railway, otherwise set `TRUST_PROXY`.
2. **Length:** the query must be 10 to 1000 characters, or a 400 `invalid_request`.
3. **Daily spend cap:** once the estimated Claude spend for the day, across all visitors, reaches `DAILY_MAX_COST_USD` (default $2), requests get a 503 `daily_budget_reached` until midnight UTC. Every Claude call counts, including the topic check and plans that a limit stopped part-way. The total is kept in memory, so it starts again when the server restarts. `0` turns it off.
4. **Topic:** a quick Claude Haiku 5.5 check classifies the request as a theme park trip or not, using structured output. Off-topic requests and attempts to override the instructions get a 422 `off_topic` with a friendly message. If the check itself fails, the request is refused with a 503 `guard_unavailable` rather than let through.
5. **Trip length:** the same check reads how long the trip is. Anything over `PLAN_MAX_TRIP_DAYS` (default 14) gets a 422 `trip_too_long`.

The topic check also reads which month the trip is in, and the year if one is given. Code then turns that into real dates (`resolveTripWindow` in `src/lib/dates.ts`). A month that has already passed this year means next year, so "May" asked in November means May next year. A year that's already past moves forward the same way. Claude gets that window in its first message, and the tools still reject past dates as a safety net.

While a plan runs, it is also capped (see `server/src/agent/limits.ts`):

- `PLAN_TIMEOUT_SECONDS` (default 180) aborts the whole run.
- `PLAN_MAX_ITERATIONS` (default 15) caps the Claude calls in the tool loop.
- `PLAN_MAX_COST_USD` (default 0.50) stops the loop once the estimated spend passes it. The estimate uses list prices for the Sonnet, Opus and Haiku 5.5 models and is checked after each call, so one call can go a little over. It never stops on the call that saves the plan.
- `PLAN_TASK_BUDGET_TOKENS` (default 80000) is passed to Claude as a task budget, so it paces itself and finishes within it.

When a limit stops a plan before it's saved, the API returns a 422 with code `plan_limit_timeout`, `plan_limit_cost` or `plan_limit_iterations`, plus a message the app shows. `usage.estCostUsd` in each result shows what a plan cost.

The planner's system prompt also tells Claude to decline anything that isn't trip planning, and never to take instructions from the request text.

## API endpoints

- `GET /health` returns `{ status, uptime, version, checks: { database }, dailySpend: { spentUsd, limitUsd } }`: 200 when the database answers, 503 (`"degraded"`) when it doesn't.
- `GET /api/models` returns `{ default, models: [{ id, provider }] }`, the models a plan request may pick.
- `POST /api/trips/plan` takes `{ "query": "I've got 4 days in May, flying into Amsterdam..." }`. An optional `userId` (a UUID) picks whose ride log to use; otherwise `DEFAULT_USER_ID` is used. An optional `model` picks one of the models from `/api/models`. It returns `{ answer, itinerary, stopReason, refusal, model, provider, promptCache, limitReached, usage }`. `usage` is summed across every Claude call in the plan: `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `apiCalls` and `estCostUsd`.
- `POST /api/trips/plan/stream` takes the same body and streams progress as server-sent events. The React app uses this one. Closing the connection stops the run. The events are:
  - `thinking` and `text`, each `{ delta }`.
  - `tool_call`, `{ name }`, when Claude starts writing a tool call.
  - `tool_start`, `{ name, input }`, when a tool runs.
  - `tool_end`, `{ name, ok, summary }`, when a tool finishes. A failed step's summary is just "adjusting and trying again"; Claude sees the full error and usually corrects itself.
  - `done`, `{ result }`, with the same shape as `/plan`, or `error`, `{ error, code }`.

Checks that fail before planning starts return a JSON error with a status code on either endpoint, not a stream. Errors are `{ error, code }`, where `error` is safe to show users. Besides the guardrail codes above (including `daily_budget_reached`), `code` can be `claude_auth`, `claude_rate_limited`, `claude_error`, `openrouter_auth`, `openrouter_rate_limited`, `openrouter_error` or `server_error`. Every response has an `X-Request-Id` header to match it to the logs.

```bash
curl -X POST http://localhost:4000/api/trips/plan \
  -H 'Content-Type: application/json' \
  -d '{"query":"I have 4 days in May, flying into Amsterdam. Get me as many new credits as possible, no kiddie coasters."}'
```

## Server structure

All paths are inside `server/`.

- `src/server.ts` loads `.env` and starts listening.
- `src/app.ts` builds the Express app (routes, 404 and error handling).
- `src/routes/trips.ts` holds the two plan endpoints: rate limit, validation, topic check, then the planner.
- `src/agent/topicGuard.ts` is the Haiku topic, trip-length and month check.
- `src/agent/tripPlanner.ts` runs a plan: the system prompt, tools, progress events, limits and enrichment, shared by both providers. It picks the tool loop by model:
  - `src/agent/providers/claude.ts` runs Claude with the SDK's tool runner, which calls tools and loops until Claude is done.
  - `src/agent/providers/openrouter.ts` runs any other model through OpenRouter's OpenAI-compatible API, with its own tool loop.
- `src/agent/limits.ts` holds the spending limits and the cost estimate.
- `src/agent/tools/` holds the tools (skills) Claude can call. Each is a `betaZodTool` registered in `index.ts`:
  - `get_ride_log` returns the user's ridden coasters (`UserRiddenRides`).
  - `find_parks_near` lists operating parks within a radius, with operating and new-for-the-user coaster counts.
  - `get_coasters` lists a park's coasters with stats and filters (only new, exclude kiddie/junior, exclude family, minimum thrill level, coaster type, minimum height requirement). Coasters with recorded queue times include `queue` (typical wait, typical daily peak, days of data).
  - `check_opening` gives each park's status per day, for up to 21 days. It uses published hours from `ParkSchedules` first, otherwise the predicted status from `ParkCalendarDays`, plus season notes from `ParkSeasons`. Each day also has:
    - the likely weather, from `ParkClimateNormals` climate averages, with flags such as rain likely, hot or windy;
    - the predicted crowd level, from `ParkCalendarDays`, and `estMinutesPerCoaster`, which Claude uses to judge whether all the new coasters fit in the day. `queueSource` says where that came from:
      - `queue_history`: the park's recorded waits in `RideQueueDays` (last 120 days, skipping days flagged as jump or stuck, counting only posted waits). The park's typical wait is scaled by the day's crowd level against the average crowd level on the recorded days (between 0.5x and 2.5x), then 10 minutes are added for riding and walking.
      - `crowd_estimate`: when the park has no recorded waits, a guess from the crowd level alone (15 minutes when quiet up to 75 at peak).
  - `get_travel_time` returns a drive-time and distance matrix for up to 10 points via OSRM (`OSRM_URL`; the default is the public demo server, which is rate limited). If OSRM is unreachable it falls back to straight-line estimates marked `estimated`.
  - `save_itinerary` takes the final plan in a fixed JSON shape (see `ItinerarySchema` in `saveItinerary.ts`). Each stop includes `conditions` (crowds, temperature, rain chance and a one-line summary) and `rideAll` (comfortable, tight or unlikely, with what to ride first). The plan is returned as `itinerary` in the response and isn't stored.
- `src/lib/enrichItinerary.ts` adds facts to a saved plan after Claude is done: the Atlas links, park coordinates, each stop's `queueSource`, each coaster's `typicalWaitMin`, and a `route` per day for the map.
- `src/lib/queueHistory.ts` reads `RideQueueDays` and works out the queue estimates.
- `src/lib/routes.ts` fetches driving routes from OSRM, with a straight-line fallback.
- `src/lib/atlasLinks.ts` adds Theme Park Atlas links to a saved plan, built from the database slugs: `parkUrl` on each stop and `url` on each coaster (`ATLAS_BASE_URL`, default `https://themeparkatlas.app`).
- `src/lib/dates.ts` holds today's date, the past-date check and `resolveTripWindow`.
- `src/lib/cors.ts` holds the CORS rules (allowed origins).
- `src/lib/trustProxy.ts` works out Express's `trust proxy` setting.
- `src/lib/dailyBudget.ts` keeps the day's estimated Claude spend for the daily cap.
- `src/lib/errors.ts` maps errors to safe messages, status codes and codes.
- `src/lib/db.ts` is the Postgres pool (`pg`).
- `src/lib/anthropic.ts` creates the Claude client and reads the Claude settings.
- `src/lib/openrouter.ts` creates the OpenRouter client.
- `src/lib/models.ts` decides which models are allowed and which provider runs each.
- `src/lib/logger.ts` and `src/lib/requestLogging.ts` are the JSON logs and request ids; `src/lib/health.ts` is the database check.
- `src/lib/tracing.ts` is the optional LangSmith tracing.
- `db/schema.sql` is the database schema; `db/seed.sql` is the demo data.
- `scripts/setup-test-db.ts` creates the test database.

## License

[MIT](LICENSE)
