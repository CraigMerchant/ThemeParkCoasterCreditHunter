import "./helpers/env.ts";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { enrichItinerary } from "../src/lib/enrichItinerary.ts";
import { drivingRoute } from "../src/lib/routes.ts";
import {
  scaleWait,
  minutesPerCoaster,
  crowdEstimateMinutes,
} from "../src/lib/queueHistory.ts";
import { validPlan } from "./helpers/fixtures.ts";
import {
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
  seedQueueHistory,
} from "./helpers/db.ts";

let ids;
let realFetch;
let routeReply;
let fetched;

before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return routeReply();
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  await closePool();
});
beforeEach(async () => {
  fetched = [];
  routeReply = () =>
    new Response(
      JSON.stringify({
        code: "Ok",
        routes: [
          {
            geometry: {
              coordinates: [
                [4.9, 52.4],
                [4.95, 51.7],
                [4.9, 51.0],
              ],
            },
          },
        ],
      }),
    );
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);

function twoParkDay() {
  const plan = validPlan({ parkId: ids.parks.near });
  plan.days[0].stops[0].newCoasters = [
    { rideId: ids.rides.wood, name: "Wood Beast" },
    { rideId: ids.rides.family, name: "Family Flyer" },
  ];
  plan.days[0].stops.push({
    ...plan.days[0].stops[0],
    parkId: ids.parks.far,
    parkName: "Test Park Far",
    newCoasters: [{ rideId: ids.rides.farCoaster, name: "Far Flyer" }],
  });
  plan.totalNewCredits = 3;
  return plan;
}

describe("queue estimates", () => {
  it("scales a recorded wait by the crowd level, within limits", () => {
    assert.equal(scaleWait(30, 5, 3), 18);
    assert.equal(scaleWait(30, 5, 10), 60);
    assert.equal(scaleWait(30, 2, 10), 75, "capped at 2.5x");
    assert.equal(scaleWait(30, 8, 1), 15, "floored at 0.5x");
    assert.equal(scaleWait(30, null, 5), 30);
    assert.equal(scaleWait(30, 5, null), 30);
  });

  it("uses history when there is some, the crowd guess when not", () => {
    assert.deepEqual(
      minutesPerCoaster(3, {
        typicalWaitMin: 30,
        avgCrowdLevel: 5,
        coastersWithData: 1,
      }),
      {
        minutes: 30,
        source: "queue_history",
        expectedWaitMin: 18,
      },
    );
    assert.deepEqual(minutesPerCoaster(9, undefined), {
      minutes: 75,
      source: "crowd_estimate",
      expectedWaitMin: null,
    });
    assert.equal(crowdEstimateMinutes(null), 35);
    assert.equal(
      minutesPerCoaster(1, {
        typicalWaitMin: 0,
        avgCrowdLevel: 4,
        coastersWithData: 1,
      }).minutes,
      10,
      "never below 5 + ride time",
    );
  });
});

describe("enrichItinerary", () => {
  it("adds coordinates, Atlas links and a driving route per day", async () => {
    const day = (await enrichItinerary(twoParkDay())).days[0];
    const [near, far] = day.stops;
    assert.deepEqual([near.latitude, near.longitude], [52.4, 4.9]);
    assert.deepEqual([far.latitude, far.longitude], [51.0, 4.9]);
    assert.equal(
      near.parkUrl,
      "https://themeparkatlas.app/parks/test-park-near",
    );
    assert.deepEqual(day.route, {
      source: "osrm",
      coordinates: [
        [52.4, 4.9],
        [51.7, 4.95],
        [51.0, 4.9],
      ],
    });
    assert.match(
      fetched[0],
      /^http:\/\/osrm\.test\/route\/v1\/driving\/4\.9,52\.4;4\.9,51\?overview=simplified&geometries=geojson$/,
    );
  });

  it("falls back to a straight line when routing fails", async () => {
    routeReply = () => {
      throw new Error("offline");
    };
    const day = (await enrichItinerary(twoParkDay())).days[0];
    assert.deepEqual(day.route, {
      source: "straight",
      coordinates: [
        [52.4, 4.9],
        [51.0, 4.9],
      ],
    });
  });

  it("doesn't fetch a route for a one-park day", async () => {
    const day = (await enrichItinerary(validPlan({ parkId: ids.parks.near })))
      .days[0];
    assert.equal(day.route, null);
    assert.equal(fetched.length, 0);
  });

  it("marks each stop's queue source and each coaster's recorded wait", async () => {
    await seedQueueHistory(ids);
    const [near, far] = (await enrichItinerary(twoParkDay())).days[0].stops;
    assert.equal(near.queueSource, "queue_history");
    assert.equal(far.queueSource, "crowd_estimate");
    assert.deepEqual(
      near.newCoasters.map((c) => [c.name, c.typicalWaitMin]),
      [
        ["Wood Beast", 30],
        ["Family Flyer", null],
      ],
    );
  });

  it("sets totalNewCredits from the coasters actually listed", async () => {
    const plan = twoParkDay();
    plan.totalNewCredits = 31; // Claude's own count can drift from its list
    const enriched = await enrichItinerary(plan);
    assert.equal(enriched.totalNewCredits, 3);
  });

  it("leaves coordinates null for unknown parks", async () => {
    const stop = (await enrichItinerary(validPlan({ parkId: 999999999 })))
      .days[0].stops[0];
    assert.equal(stop.latitude, null);
    assert.equal(stop.parkUrl, null);
  });
});

describe("drivingRoute", () => {
  it("returns a straight line for a single point", async () => {
    assert.deepEqual(await drivingRoute([{ latitude: 1, longitude: 2 }]), {
      source: "straight",
      coordinates: [[1, 2]],
    });
  });

  it("falls back when OSRM has no route", async () => {
    routeReply = () => new Response(JSON.stringify({ code: "NoRoute" }));
    const route = await drivingRoute([
      { latitude: 1, longitude: 2 },
      { latitude: 3, longitude: 4 },
    ]);
    assert.equal(route.source, "straight");
  });
});
