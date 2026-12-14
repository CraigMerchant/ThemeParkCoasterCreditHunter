// Opt-in eval: runs real trip requests through the real guard and planner,
// checks each itinerary in code, and prints a pass rate and the cost.
//
//   npm run eval                                      all cases
//   npm run eval -- --case amsterdam-may,tokyo-2-days  some cases
//   npm run eval -- --model claude-sonnet-5-5         plan with another model
//   npm run eval -- --model openai/gpt-5.2            ...or any OpenRouter model
//   npm run eval -- --dry-run                         list the cases, call nothing
//
// This spends real credits (Claude, and OpenRouter for OpenRouter models).
// It is never part of `npm test`.
import { mkdirSync, writeFileSync } from "node:fs";
import { CASES } from "./cases.ts";
import { gradeItinerary, type CheckResult } from "./graders.ts";
import type { EnrichedItinerary } from "../src/lib/enrichItinerary.ts";
import type { PlanUsage } from "../src/agent/types.ts";
import { checkTopic, GUARD_MODEL } from "../src/agent/topicGuard.ts";
import { planTrip } from "../src/agent/tripPlanner.ts";
import { estimateCostUsd, LIMITS } from "../src/agent/limits.ts";
import { DEFAULT_MODEL, providerFor } from "../src/lib/models.ts";
import { resolveTripWindow } from "../src/lib/dates.ts";
import { pool } from "../src/lib/db.ts";

const args = process.argv.slice(2);
const caseArg = args.includes("--case")
  ? (args[args.indexOf("--case") + 1] ?? "")
  : null;
const modelArg = args.includes("--model")
  ? args[args.indexOf("--model") + 1]
  : null;
if (args.includes("--model") && (!modelArg || modelArg.startsWith("--"))) {
  throw new Error(
    "--model needs a model id, e.g. --model claude-sonnet-5-5 or --model openai/gpt-5.2",
  );
}
const MODEL = modelArg || DEFAULT_MODEL;
const only = caseArg?.split(",").filter(Boolean);
const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
if (only && cases.length !== only.length) {
  throw new Error(
    `Unknown case in --case. Known cases: ${CASES.map((c) => c.id).join(", ")}`,
  );
}

if (args.includes("--dry-run")) {
  console.log(`${cases.length} cases for ${MODEL} (no Claude calls made):`);
  for (const c of cases) console.log(`  ${c.id.padEnd(20)} ${c.query}`);
  await pool.end();
  process.exit(0);
}

const userId = process.env.EVAL_USER_ID || process.env.DEFAULT_USER_ID;
// The topic check always runs on Claude.
if (!process.env.ANTHROPIC_API_KEY)
  throw new Error("ANTHROPIC_API_KEY is not set in server/.env");
if (providerFor(MODEL) === "openrouter" && !process.env.OPENROUTER_API_KEY)
  throw new Error(
    `OPENROUTER_API_KEY is not set in server/.env (needed for ${MODEL})`,
  );
if (!userId)
  throw new Error("Set DEFAULT_USER_ID (or EVAL_USER_ID) in server/.env");

const money = (n: number | null) => (n == null ? "n/a" : `$${n.toFixed(4)}`);
const camel = (u: {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}) => ({
  inputTokens: u.input_tokens ?? 0,
  outputTokens: u.output_tokens ?? 0,
  cacheReadTokens: u.cache_read_input_tokens ?? 0,
  cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
});

console.log(
  `Running ${cases.length} cases with ${MODEL} (guard ${GUARD_MODEL}), ` +
    `at most ${money(LIMITS.maxCostUsd)} per plan. This spends real credits.\n`,
);

interface CaseResult {
  id: string;
  query: string;
  checks: CheckResult[];
  costUsd: number;
  error: string | null;
  itinerary?: EnrichedItinerary | null;
  credits?: number;
  apiCalls?: number;
  seconds?: number;
  pass?: boolean;
}

const results: CaseResult[] = [];
for (const testCase of cases) {
  const started = Date.now();
  const result: CaseResult = {
    id: testCase.id,
    query: testCase.query,
    checks: [],
    costUsd: 0,
    error: null,
  };
  let planUsage: PlanUsage | null = null as PlanUsage | null;
  try {
    const verdict = await checkTopic(testCase.query, {
      onUsage: (u, model) => {
        result.costUsd += estimateCostUsd(model, camel(u)) ?? 0;
      },
    });
    if (!verdict.onTopic)
      throw new Error(`guard rejected it: ${verdict.reason}`);
    const plan = await planTrip(testCase.query, {
      userId,
      tripWindow: resolveTripWindow(verdict),
      tripDays: verdict.tripDays,
      model: MODEL,
      onUsage: (u) => {
        planUsage = u;
      },
    });
    result.checks = await gradeItinerary(plan.itinerary, testCase, { userId });
    result.itinerary = plan.itinerary;
    result.credits = plan.itinerary?.totalNewCredits ?? 0;
  } catch (err) {
    result.error = (err as Error).message;
  }
  result.costUsd += planUsage?.estCostUsd ?? 0;
  result.apiCalls = planUsage?.apiCalls ?? 0;
  result.seconds = Math.round((Date.now() - started) / 1000);
  result.pass =
    !result.error &&
    result.checks.length > 0 &&
    result.checks.every((c) => c.pass);
  results.push(result);

  console.log(
    `${result.pass ? "PASS" : "FAIL"}  ${testCase.id}  (${result.credits ?? 0} credits, ${result.seconds}s, ${result.apiCalls} calls, ${money(result.costUsd)})`,
  );
  if (result.error) console.log(`      error: ${result.error}`);
  for (const c of result.checks) {
    if (!c.pass)
      for (const p of c.problems) console.log(`      ${c.check}: ${p}`);
    for (const n of c.notes) console.log(`      note (${c.check}): ${n}`);
  }
}

const passed = results.filter((r) => r.pass).length;
const allChecks = results.flatMap((r) => r.checks);
const checksPassed = allChecks.filter((c) => c.pass).length;
const totalCost = results.reduce((sum, r) => sum + r.costUsd, 0);

console.log("\nBy check:");
for (const name of new Set(allChecks.map((c) => c.check))) {
  const these = allChecks.filter((c) => c.check === name);
  console.log(
    `  ${name.padEnd(14)} ${these.filter((c) => c.pass).length}/${these.length}`,
  );
}
const pct = Math.round((passed / results.length) * 100);
console.log(
  `\nPass rate: ${passed}/${results.length} cases (${pct}%), ${checksPassed}/${allChecks.length} checks`,
);
const totalCredits = results.reduce((sum, r) => sum + (r.credits ?? 0), 0);
console.log(
  `Credits planned: ${totalCredits} in total, ${(totalCredits / results.length).toFixed(1)} per trip`,
);
console.log(
  `Cost: ${money(totalCost)} this run, ${money(totalCost / results.length)} per plan on average`,
);

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = new URL("./results/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(
  new URL(`${stamp}-${MODEL.replaceAll("/", "_")}.json`, dir),
  JSON.stringify(
    {
      model: MODEL,
      guardModel: GUARD_MODEL,
      ranAt: new Date().toISOString(),
      passed,
      total: results.length,
      totalCostUsd: totalCost,
      results,
    },
    null,
    2,
  ),
);
console.log(`Details saved to server/eval/results/${stamp}-${MODEL}.json`);

await pool.end();
process.exit(passed === results.length ? 0 : 1);
