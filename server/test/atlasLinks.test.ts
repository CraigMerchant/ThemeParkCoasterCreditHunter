import "./helpers/env.ts";
import { describe, it, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { addAtlasLinks, parkUrl, rideUrl } from "../src/lib/atlasLinks.ts";
import { validPlan } from "./helpers/fixtures.ts";
import {
  beginTestTransaction,
  rollbackTestTransaction,
  closePool,
  seed,
} from "./helpers/db.ts";

let ids;
beforeEach(async () => {
  await beginTestTransaction();
  ids = await seed();
});
afterEach(rollbackTestTransaction);
after(closePool);

describe("Atlas links", () => {
  it("builds park and ride URLs in the Atlas format", () => {
    assert.equal(
      parkUrl("tokyo_disneyland"),
      "https://themeparkatlas.app/parks/tokyo_disneyland",
    );
    assert.equal(
      rideUrl("tokyo_disneyland", "big_thunder_mountain_627"),
      "https://themeparkatlas.app/parks/tokyo_disneyland/rides/big_thunder_mountain_627",
    );
  });

  it("adds links from database slugs to each stop and coaster", async () => {
    const plan = validPlan({ parkId: ids.parks.near });
    plan.days[0].stops[0].newCoasters = [
      { rideId: ids.rides.wood, name: "Wood Beast" },
      { rideId: ids.rides.family, name: "Family Flyer" },
    ];
    const linked = await addAtlasLinks(plan);
    const stop = linked.days[0].stops[0];
    assert.equal(
      stop.parkUrl,
      "https://themeparkatlas.app/parks/test-park-near",
    );
    assert.deepEqual(
      stop.newCoasters.map((c) => c.url),
      [
        "https://themeparkatlas.app/parks/test-park-near/rides/wood-beast",
        "https://themeparkatlas.app/parks/test-park-near/rides/family-flyer",
      ],
    );
  });

  it("uses the ride's own park even if it was listed under another stop", async () => {
    const plan = validPlan({ parkId: ids.parks.near });
    plan.days[0].stops[0].newCoasters = [
      { rideId: ids.rides.farCoaster, name: "Far Flyer" },
    ];
    const linked = await addAtlasLinks(plan);
    assert.equal(
      linked.days[0].stops[0].newCoasters[0].url,
      "https://themeparkatlas.app/parks/test-park-far/rides/far-flyer",
    );
  });

  it("leaves links null for IDs that aren't in the database", async () => {
    const plan = validPlan({ parkId: 999999999 });
    plan.days[0].stops[0].newCoasters = [
      { rideId: 999999998, name: "Made Up" },
    ];
    const linked = await addAtlasLinks(plan);
    assert.equal(linked.days[0].stops[0].parkUrl, null);
    assert.equal(linked.days[0].stops[0].newCoasters[0].url, null);
  });

  it("doesn't change the original itinerary", async () => {
    const plan = validPlan({ parkId: ids.parks.near });
    await addAtlasLinks(plan);
    assert.equal((plan.days[0].stops[0] as any).parkUrl, undefined);
  });
});
