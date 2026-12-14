// Opt-in eval: runs real trip requests through the real guard and planner,
// checks each itinerary in code, and prints a pass rate and the cost.
//
//   npm run eval                                      all cases
//   npm run eval -- --case amsterdam-may,tokyo-2-days  some cases
//   npm run eval -- --model claude-sonnet-5-5         plan with another model
//   npm run eval -- --dry-run                         list the cases, call nothing
//
// This spends real Claude credits. It is never part of `npm test`.
import { mkdirSync, writeFileSync } from "node:fs";
import { CASES } from "./cases.js";
import { gradeItinerary } from "./graders.js";
import { checkTopic, GUARD_MODEL } from "../src/agent/topicGuard.js";
import { planTrip } from "../src/agent/tripPlanner.js";
import { estimateCostUsd, LIMITS } from "../src/agent/limits.js";
import { CLAUDE_MODEL } from "../src/lib/anthropic.js";
import { resolveTripWindow } from "../src/lib/dates.js";
import { pool } from "../src/lib/db.js";

const args = process.argv.slice(2);
const caseArg = args.includes("--case")
  ? (args[args.indexOf("--case") + 1] ?? "")
  : null;
const modelArg = args.includes("--model")
  ? args[args.indexOf("--model") + 1]
  : null;
if (args.includes("--model") && !modelArg?.startsWith("claude-")) {
  throw new Error("--model needs a model id, e.g. --model claude-sonnet-5-5");
}
const MODEL = modelArg || CLAUDE_MODEL;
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
if (!process.env.ANTHROPIC_API_KEY)
  throw new Error("ANTHROPIC_API_KEY is not set in server/.env");
if (!userId)
  throw new Error("Set DEFAULT_USER_ID (or EVAL_USER_ID) in server/.env");

const money = (n) => (n == null ? "n/a" : `$${n.toFixed(4)}`);
const camel = (u) => ({
  inputTokens: u.input_tokens ?? 0,
  outputTokens: u.output_tokens ?? 0,
  cacheReadTokens: u.cache_read_input_tokens ?? 0,
  cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
});

console.log(
  `Running ${cases.length} cases with ${MODEL} (guard ${GUARD_MODEL}), ` +
    `at most ${money(LIMITS.maxCostUsd)} per plan. This spends real credits.\n`,
);

const results = [];
for (const testCase of cases) {
  const started = Date.now();
  const result = {
    id: testCase.id,
    query: testCase.query,
    checks: [],
    costUsd: 0,
    error: null,
  };
  let planUsage = null;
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
    result.error = err.message;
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
for (const name of [...new Set(allChecks.map((c) => c.check))]) {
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
  new URL(`${stamp}-${MODEL}.json`, dir),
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
