import "./helpers/env.ts";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createTools } from "../src/agent/tools/index.ts";
import { ItinerarySchema } from "../src/agent/tools/saveItinerary.ts";
import {
  USER_ID,
  DAY_HOT,
  DAY_MILD,
  DAY_EMPTY,
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
  seedQueueHistory,
} from "./helpers/db.ts";

// Run a tool the way the tool runner does: validate (and apply defaults) with
// its schema, then call run() and parse the JSON it returns.
async function call(tool, input) {
  const args = tool.parse(input);
  return JSON.parse(await tool.run(args));
}

let ids;
let tools;
let saved;

beforeEach(async () => {
  await beginTestTransaction();
  ids = await seed();
  saved = [];
  tools = Object.fromEntries(
    createTools({ userId: USER_ID, onSave: (p) => saved.push(p) }).map((t) => [
      t.name,
      t,
    ]),
  );
});
afterEach(rollbackTestTransaction);
after(closePool);

describe("tool registry", () => {
  it("registers all six tools with a description and input schema", () => {
    assert.deepEqual(Object.keys(tools).sort(), [
      "check_opening",
      "find_parks_near",
      "get_coasters",
      "get_ride_log",
      "get_travel_time",
      "save_itinerary",
    ]);
    for (const tool of Object.values(tools) as any[]) {
      assert.ok(
        tool.description.length > 40,
        `${tool.name} needs a useful description`,
      );
      assert.equal(tool.input_schema.type, "object");
    }
  });
});

describe("get_ride_log", () => {
  it("returns only the user's coaster credits by default", async () => {
    const result = await call(tools.get_ride_log, {});
    assert.equal(result.count, 1);
    assert.equal(result.rides[0].name, "Big Thriller");
    assert.equal(result.rides[0].park, "Test Park Near");
    assert.equal(result.rides[0].timesRidden, 3);
  });

  it("includes non-coasters when coastersOnly is false", async () => {
    const result = await call(tools.get_ride_log, { coastersOnly: false });
    assert.deepEqual(result.rides.map((r) => r.name).sort(), [
      "Big Thriller",
      "Carousel",
    ]);
  });

  it("never includes another user's rides", async () => {
    const result = await call(tools.get_ride_log, { coastersOnly: false });
    assert.ok(!result.rides.some((r) => r.name === "Wood Beast"));
  });
});

describe("find_parks_near", () => {
  const amsterdam = { latitude: 52.37, longitude: 4.9 };

  it("lists operating parks in range, nearest first, with distances", async () => {
    const result = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 300,
    });
    assert.deepEqual(
      result.parks.map((p) => p.name),
      ["Test Park Near", "Test Park Far"],
    );
    assert.ok(result.parks[0].distanceKm > 2 && result.parks[0].distanceKm < 5);
    assert.ok(
      result.parks[1].distanceKm > 140 && result.parks[1].distanceKm < 165,
    );
  });

  it("leaves out closed parks", async () => {
    const result = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 300,
    });
    assert.ok(!result.parks.some((p) => p.name === "Test Park Closed"));
  });

  it("respects the radius", async () => {
    const result = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 50,
    });
    assert.deepEqual(
      result.parks.map((p) => p.name),
      ["Test Park Near"],
    );
  });

  it("counts operating coasters and the ones new to the user", async () => {
    const result = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 50,
    });
    // Near park: 5 operating coasters (Old Timer is removed), Big Thriller already ridden.
    assert.equal(result.parks[0].operatingCoasters, 5);
    assert.equal(result.parks[0].newCoasters, 4);
  });

  it("filters by minimum new coasters", async () => {
    const result = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 300,
      minNewCoasters: 2,
    });
    assert.deepEqual(
      result.parks.map((p) => p.name),
      ["Test Park Near"],
    );
  });

  it("can leave kiddie and family coasters out of the counts, like get_coasters", async () => {
    const all = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 50,
    });
    const noKiddie = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 50,
      excludeKiddie: true,
    });
    const noFamily = await call(tools.find_parks_near, {
      ...amsterdam,
      radiusKm: 50,
      excludeFamily: true,
    });
    assert.equal(all.parks[0].newCoasters, 4);
    assert.equal(
      noKiddie.parks[0].newCoasters,
      2,
      "Wood Beast and Family Flyer",
    );
    assert.equal(noFamily.parks[0].newCoasters, 1, "Wood Beast");
    const coasters = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      excludeKiddie: true,
    });
    assert.equal(
      coasters.count,
      noKiddie.parks[0].newCoasters,
      "the two tools agree",
    );
  });

  it("rejects coordinates out of range", () => {
    assert.throws(() =>
      tools.find_parks_near.parse({ latitude: 200, longitude: 0 }),
    );
  });
});

describe("get_coasters", () => {
  const names = (result) => result.coasters.map((c) => c.name).sort();

  it("returns only new, operating coasters by default", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
    });
    assert.deepEqual(names(result), [
      "Family Flyer",
      "Gentle Loop",
      "Little Dipper",
      "Wood Beast",
    ]);
    assert.ok(result.coasters.every((c) => c.ridden === false));
  });

  it("includes ridden coasters when onlyNew is false", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      onlyNew: false,
    });
    const thriller = result.coasters.find((c) => c.name === "Big Thriller");
    assert.equal(thriller.ridden, true);
    assert.equal(thriller.heightM, 60);
  });

  it("excludeKiddie drops kiddie/junior ride types and low thrill levels", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      excludeKiddie: true,
    });
    assert.deepEqual(names(result), ["Family Flyer", "Wood Beast"]);
  });

  it("excludeFamily also drops family coasters", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      excludeFamily: true,
    });
    assert.deepEqual(names(result), ["Wood Beast"]);
  });

  it("filters by minimum thrill level", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      onlyNew: false,
      minThrillLevel: "High",
    });
    assert.deepEqual(names(result), ["Big Thriller", "Wood Beast"]);
  });

  it("filters by coaster type and height requirement", async () => {
    const wooden = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      coasterType: "Wooden",
    });
    assert.deepEqual(names(wooden), ["Wood Beast"]);
    const tall = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      onlyNew: false,
      minHeightRequirementCm: 130,
    });
    assert.deepEqual(names(tall), ["Big Thriller"]);
  });

  it("includes removed coasters only when asked", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
      includeClosed: true,
    });
    assert.ok(names(result).includes("Old Timer"));
  });

  it("marks kiddie and family coasters, and treats a 0 cm height as unknown", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
    });
    const byName = Object.fromEntries(result.coasters.map((c) => [c.name, c]));
    assert.equal(byName["Little Dipper"].isKiddie, true);
    assert.equal(byName["Family Flyer"].isFamily, true);
    assert.equal(byName["Family Flyer"].isKiddie, false);
    assert.equal(byName["Gentle Loop"].minHeightCm, null);
  });

  it("adds recorded queue times where there are any", async () => {
    await seedQueueHistory(ids);
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near],
    });
    const byName = Object.fromEntries(result.coasters.map((c) => [c.name, c]));
    // The flagged 300-minute day is ignored; closed and down slots don't count.
    assert.deepEqual(byName["Wood Beast"].queue, {
      typicalWaitMin: 30,
      peakWaitMin: 30,
      daysOfData: 2,
    });
    assert.equal(byName["Family Flyer"].queue, null);
  });

  it("works across several parks", async () => {
    const result = await call(tools.get_coasters, {
      parkIds: [ids.parks.near, ids.parks.far],
      excludeKiddie: true,
    });
    assert.deepEqual(names(result), [
      "Family Flyer",
      "Far Flyer",
      "Wood Beast",
    ]);
  });
});

describe("check_opening", () => {
  const run = (startDate, endDate, parkIds = [ids.parks.near]) =>
    call(tools.check_opening, { parkIds, startDate, endDate });

  it("uses published hours first, converted to park local time", async () => {
    const { days } = await run(DAY_HOT, DAY_HOT);
    assert.equal(days.length, 1);
    assert.equal(days[0].status, "open");
    assert.equal(days[0].source, "schedule");
    assert.equal(days[0].confidence, "high");
    // 08:00-16:00 UTC is 10:00-18:00 in Amsterdam in June; extra hours are ignored.
    assert.equal(days[0].opens, "10:00");
    assert.equal(days[0].closes, "18:00");
  });

  it("falls back to the predicted calendar, then to unknown", async () => {
    const { days } = await run(DAY_HOT, DAY_EMPTY);
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    assert.equal(byDate[DAY_MILD].status, "likely_closed");
    assert.equal(byDate[DAY_MILD].source, "calendar");
    assert.equal(byDate[DAY_MILD].confidence, "medium");
    assert.equal(byDate[DAY_EMPTY].status, "unknown");
    assert.equal(byDate[DAY_EMPTY].source, null);
  });

  it("adds the matching season notes", async () => {
    const { days } = await run(DAY_MILD, DAY_MILD);
    assert.equal(days[0].seasonNotes, "Test summer season");
    assert.equal(days[0].seasonConfirmed, false);
  });

  it("adds crowd level, a label and minutes per coaster", async () => {
    const { days } = await run(DAY_HOT, DAY_EMPTY);
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    // No queue history seeded here, so these are the crowd-level guesses.
    assert.deepEqual(byDate[DAY_HOT].crowd, {
      level: 3,
      label: "quiet",
      estMinutesPerCoaster: 15,
      expectedWaitMin: null,
      queueSource: "crowd_estimate",
    });
    assert.deepEqual(byDate[DAY_MILD].crowd, {
      level: 9,
      label: "very busy",
      estMinutesPerCoaster: 75,
      expectedWaitMin: null,
      queueSource: "crowd_estimate",
    });
    assert.equal(byDate[DAY_EMPTY].crowd.label, "unknown");
  });

  it("uses recorded queue times, scaled to the day's crowd level, when the park has them", async () => {
    await seedQueueHistory(ids);
    const { days } = await run(DAY_HOT, DAY_EMPTY);
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    // History: typical wait 30 min at an average crowd of 5.
    // Crowd 3: 30 x 3/5 = 18 min wait, +10 ride and walk = 28, rounded to 30.
    assert.deepEqual(byDate[DAY_HOT].crowd, {
      level: 3,
      label: "quiet",
      estMinutesPerCoaster: 30,
      expectedWaitMin: 18,
      queueSource: "queue_history",
      coastersWithQueueData: 1,
    });
    // Crowd 9: 30 x 9/5 = 54, +10 = 64, rounded to 65.
    assert.equal(byDate[DAY_MILD].crowd.estMinutesPerCoaster, 65);
    // No crowd prediction: the typical wait as recorded, 30 + 10.
    assert.equal(byDate[DAY_EMPTY].crowd.estMinutesPerCoaster, 40);
  });

  it("keeps the crowd-level guess for parks without queue history", async () => {
    await seedQueueHistory(ids);
    const { days } = await run(DAY_HOT, DAY_HOT, [ids.parks.far]);
    assert.equal(days[0].crowd.queueSource, "crowd_estimate");
  });

  it("adds likely weather with flags for rain, heat and wind", async () => {
    const { days } = await run(DAY_HOT, DAY_MILD);
    const [hot, mild] = days;
    assert.equal(hot.weather.highC, 30);
    assert.equal(hot.weather.rainChancePct, 60);
    assert.ok(hot.weather.flags.includes("rain likely"));
    assert.ok(hot.weather.flags.includes("hot"));
    assert.ok(hot.weather.flags.some((f) => f.startsWith("heavy rain")));
    assert.ok(hot.weather.flags.some((f) => f.startsWith("windy")));
    assert.deepEqual(mild.weather.flags, []);
  });

  it("returns null weather when there are no climate normals", async () => {
    const { days } = await run(DAY_HOT, DAY_HOT, [ids.parks.far]);
    assert.equal(days[0].weather, null);
  });

  it("rejects dates in the past", async () => {
    await assert.rejects(run("2020-01-01", "2020-01-02"), /in the past/);
  });

  it("rejects ranges over 21 days or backwards", async () => {
    await assert.rejects(run("2099-06-01", "2099-06-30"), /at most 21 days/);
    await assert.rejects(
      run("2099-06-05", "2099-06-01"),
      /on or after startDate/,
    );
  });

  it("rejects badly formatted dates", () => {
    assert.throws(() =>
      tools.check_opening.parse({
        parkIds: [1],
        startDate: "1 June",
        endDate: "2099-06-01",
      }),
    );
  });
});

describe("get_travel_time", () => {
  const points = [
    { label: "Amsterdam", latitude: 52.37, longitude: 4.9 },
    { label: "Park", latitude: 52.44, longitude: 5.76 },
  ];
  let realFetch;
  before(() => {
    realFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("turns an OSRM table into rounded legs in both directions", async () => {
    let requested;
    globalThis.fetch = async (url) => {
      requested = String(url);
      return new Response(
        JSON.stringify({
          code: "Ok",
          durations: [
            [0, 4260],
            [4300, 0],
          ],
          distances: [
            [0, 76316],
            [79649, 0],
          ],
        }),
      );
    };
    const result = await call(tools.get_travel_time, { points });
    assert.match(
      requested,
      /^http:\/\/osrm\.test\/table\/v1\/driving\/4\.9,52\.37;5\.76,52\.44\?/,
    );
    assert.equal(result.source, "osrm");
    assert.deepEqual(result.legs, [
      { from: "Amsterdam", to: "Park", driveMinutes: 71, distanceKm: 76.3 },
      { from: "Park", to: "Amsterdam", driveMinutes: 72, distanceKm: 79.6 },
    ]);
  });

  it("falls back to straight-line estimates when OSRM is down", async () => {
    globalThis.fetch = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    const result = await call(tools.get_travel_time, { points });
    assert.equal(result.source, "estimated");
    assert.ok(result.legs[0].distanceKm > 70 && result.legs[0].distanceKm < 90);
    assert.ok(
      result.legs[0].driveMinutes > 50 && result.legs[0].driveMinutes < 70,
    );
  });

  it("falls back when OSRM returns an error code", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ code: "NoRoute" }));
    const result = await call(tools.get_travel_time, { points });
    assert.equal(result.source, "estimated");
  });

  it("needs 2 to 10 points", () => {
    assert.throws(() =>
      tools.get_travel_time.parse({ points: points.slice(0, 1) }),
    );
  });
});

describe("save_itinerary", () => {
  const plan = (date = DAY_HOT) => ({
    title: "Test trip",
    summary: "A test.",
    startLocation: "Amsterdam",
    totalNewCredits: 2,
    warnings: [],
    days: [
      {
        dayNumber: 1,
        date,
        notes: null,
        stops: [
          {
            parkId: 1,
            parkName: "Test Park Near",
            openingStatus: "open",
            openingConfidence: "high",
            hours: "10:00-18:00",
            driveMinutesFromPrevious: 5,
            conditions: {
              crowdLevel: 3,
              crowdLabel: "quiet",
              highC: 30,
              lowC: 18,
              rainChancePct: 60,
              summary: "Hot and wet.",
            },
            rideAll: {
              verdict: "comfortable",
              estMinutesNeeded: 30,
              note: "Easy.",
            },
            newCoasters: [
              { rideId: 2, name: "Wood Beast" },
              { rideId: 4, name: "Family Flyer" },
            ],
          },
        ],
      },
    ],
  });

  it("hands the plan to onSave and confirms", async () => {
    const result = await call(tools.save_itinerary, plan());
    assert.deepEqual(result, { saved: true, totalNewCredits: 2 });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].title, "Test trip");
  });

  it("accepts days without a date", async () => {
    await call(tools.save_itinerary, plan(null));
    assert.equal(saved.length, 1);
  });

  it("rejects plans with past dates", async () => {
    await assert.rejects(
      call(tools.save_itinerary, plan("2020-05-01")),
      /in the past/,
    );
    assert.equal(saved.length, 0);
  });

  it("rejects plans missing required fields", () => {
    const broken = plan();
    delete broken.days[0].stops[0].rideAll;
    assert.throws(() => ItinerarySchema.parse(broken));
    assert.throws(() => tools.save_itinerary.parse({ ...plan(), days: [] }));
  });

  it("only allows the three ride-all verdicts", () => {
    const odd = plan();
    odd.days[0].stops[0].rideAll.verdict = "maybe";
    assert.throws(() => ItinerarySchema.parse(odd));
  });
});
