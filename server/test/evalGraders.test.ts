// Checks the eval's graders against known fixtures. No Claude calls: this is
// part of `npm test`, while `npm run eval` itself stays opt-in.
import "./helpers/env.ts";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { gradeItinerary } from "../eval/graders.ts";
import { CASES, type EvalCase } from "../eval/cases.ts";
import { validPlan } from "./helpers/fixtures.ts";
import {
  USER_ID,
  DAY_HOT,
  DAY_MILD,
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
} from "./helpers/db.ts";

// "Today" for these tests, so the June 2099 fixture days are in the window.
const TODAY = "2099-01-01";
const JUNE: EvalCase = { id: "test", maxDays: 3, month: 6 };

let ids;
let realFetch;
let driveSeconds;

before(() => {
  realFetch = globalThis.fetch;
  // Stub routing: every leg takes `driveSeconds`.
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        code: "Ok",
        durations: [
          [0, driveSeconds],
          [driveSeconds, 0],
        ],
        distances: [
          [0, 1000],
          [1000, 0],
        ],
      }),
    );
});
after(async () => {
  globalThis.fetch = realFetch;
  await closePool();
});
beforeEach(async () => {
  driveSeconds = 30 * 60;
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);

// A plan at the near park on DAY_HOT with two genuinely new coasters.
function goodPlan() {
  const plan = validPlan({ parkId: ids.parks.near, date: DAY_HOT });
  plan.days[0].stops[0].newCoasters = [
    { rideId: ids.rides.wood, name: "Wood Beast" },
    { rideId: ids.rides.family, name: "Family Flyer" },
  ];
  plan.totalNewCredits = 2;
  return plan;
}

const grade = (plan, testCase = JUNE) =>
  gradeItinerary(plan, testCase, { userId: USER_ID, today: TODAY });
const result = (checks, name) => checks.find((c) => c.check === name);
const failed = (checks) => checks.filter((c) => !c.pass).map((c) => c.check);

describe("eval cases", () => {
  it("has 5 to 10 cases with unique ids, a query and a month", () => {
    assert.ok(CASES.length >= 5 && CASES.length <= 10);
    assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
    for (const c of CASES) {
      assert.ok(c.query.length > 20, c.id);
      assert.ok(c.month >= 1 && c.month <= 12, c.id);
      assert.ok(c.maxDays >= 1, c.id);
    }
  });
});

describe("eval graders", () => {
  it("passes a good plan on every check", async () => {
    const checks = await grade(goodPlan());
    assert.deepEqual(failed(checks), []);
    assert.deepEqual(
      checks.map((c) => c.check),
      [
        "plan_shape",
        "dates",
        "parks_open",
        "credits_new",
        "preferences",
        "drive_times",
      ],
    );
  });

  it("fails when no plan was saved", async () => {
    const checks = await grade(null);
    assert.deepEqual(
      checks.map((c) => [c.check, c.pass]),
      [["plan_saved", false]],
    );
  });

  it("fails plans with more days than asked for", async () => {
    const plan = goodPlan();
    plan.days = [
      plan.days[0],
      { ...plan.days[0], dayNumber: 2, date: DAY_MILD },
    ];
    const checks = await grade(plan, { ...JUNE, maxDays: 1 });
    assert.match(
      result(checks, "plan_shape").problems[0],
      /2 days planned, asked for at most 1/,
    );
  });

  it("fails dates outside the asked-for month, in the past, or repeated", async () => {
    const outside = goodPlan();
    outside.days[0].date = "2099-07-01";
    assert.match(
      result(await grade(outside), "dates").problems[0],
      /outside June 2099/,
    );

    const past = goodPlan();
    past.days[0].date = "2098-06-01";
    assert.ok(
      result(await grade(past), "dates").problems.some((p) =>
        /in the past/.test(p),
      ),
    );

    const twice = goodPlan();
    twice.days.push({ ...twice.days[0], dayNumber: 2 });
    assert.ok(
      result(await grade(twice), "dates").problems.some((p) =>
        /more than one day/.test(p),
      ),
    );
  });

  it("fails a park planned on a day it's predicted closed", async () => {
    const plan = goodPlan();
    plan.days[0].date = DAY_MILD; // likely_closed in the fixtures
    const parks = result(await grade(plan), "parks_open");
    assert.equal(parks.pass, false);
    assert.match(
      parks.problems[0],
      /Test Park Near is likely_closed on 2099-06-02/,
    );
  });

  it("notes, but doesn't fail, days with no opening data", async () => {
    const plan = goodPlan();
    plan.days[0].date = "2099-06-03";
    const parks = result(await grade(plan), "parks_open");
    assert.equal(parks.pass, true);
    assert.match(parks.notes[0], /no opening data/);
  });

  it("fails credits the user already has, non-coasters, wrong parks, duplicates and bad totals", async () => {
    const plan = goodPlan();
    plan.days[0].stops[0].newCoasters = [
      { rideId: ids.rides.thriller, name: "Big Thriller" }, // already ridden
      { rideId: ids.rides.carousel, name: "Carousel" }, // not a coaster
      { rideId: ids.rides.farCoaster, name: "Far Flyer" }, // another park
      { rideId: ids.rides.removed, name: "Old Timer" }, // removed
      { rideId: ids.rides.wood, name: "Wood Beast" },
      { rideId: ids.rides.wood, name: "Wood Beast" }, // twice
      { rideId: 999999999, name: "Made Up" }, // doesn't exist
    ];
    plan.totalNewCredits = 3;
    const problems = result(await grade(plan), "credits_new").problems.join(
      "\n",
    );
    assert.match(problems, /Big Thriller .* already in the ride log/);
    assert.match(problems, /Carousel .* isn't a roller coaster/);
    assert.match(problems, /Far Flyer .* isn't at Test Park Near/);
    assert.match(problems, /Old Timer .* is Removed/);
    assert.match(problems, /Wood Beast .* listed more than once/);
    assert.match(problems, /Made Up .* isn't in the database/);
    assert.match(problems, /totalNewCredits says 3 but 7 coasters are listed/);
  });

  it("checks the case's coaster preferences", async () => {
    const plan = goodPlan();
    plan.days[0].stops[0].newCoasters.push({
      rideId: ids.rides.kiddie,
      name: "Little Dipper",
    });
    plan.totalNewCredits = 3;

    assert.equal(
      result(await grade(plan), "preferences").pass,
      true,
      "no preference set",
    );
    const kiddie = result(
      await grade(plan, { ...JUNE, excludeKiddie: true }),
      "preferences",
    );
    assert.deepEqual(kiddie.problems, [
      `Little Dipper (${ids.rides.kiddie}) is a kiddie coaster`,
    ]);

    const family = result(
      await grade(plan, { ...JUNE, excludeFamily: true }),
      "preferences",
    );
    assert.ok(
      family.problems.some((p) => /Family Flyer .* family coaster/.test(p)),
    );

    const thrills = result(
      await grade(plan, { ...JUNE, minThrillLevel: "High" }),
      "preferences",
    );
    assert.ok(
      thrills.problems.some((p) =>
        /Family Flyer .* is Medium, below High/.test(p),
      ),
    );
    assert.ok(!thrills.problems.some((p) => /Wood Beast/.test(p)));
  });

  it("fails same-day drives over the limit, allows longer overnight moves", async () => {
    driveSeconds = 150 * 60;
    const sameDay = goodPlan();
    sameDay.days[0].stops.push({
      ...sameDay.days[0].stops[0],
      parkId: ids.parks.far,
      parkName: "Test Park Far",
      newCoasters: [{ rideId: ids.rides.farCoaster, name: "Far Flyer" }],
    });
    sameDay.totalNewCredits = 3;
    const drive = result(await grade(sameDay), "drive_times");
    assert.equal(drive.pass, false);
    assert.match(
      drive.problems[0],
      /Test Park Near to Test Park Far is 150 min \(same day limit 120\)/,
    );

    const overnight = goodPlan();
    overnight.days.push({
      ...overnight.days[0],
      dayNumber: 2,
      date: "2099-06-03",
      stops: [{ ...sameDay.days[0].stops[1] }],
    });
    overnight.totalNewCredits = 3;
    assert.equal(result(await grade(overnight), "drive_times").pass, true);

    driveSeconds = 300 * 60;
    assert.equal(result(await grade(overnight), "drive_times").pass, false);
  });
});
