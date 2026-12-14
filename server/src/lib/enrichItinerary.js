// Adds facts from the database to a saved plan, after Claude is done, so the
// app never relies on Claude for them: Atlas links, park coordinates, where
// each park's queue estimate came from, each coaster's recorded wait, and a
// driving route per day for the map.
import { query } from "./db.js";
import { addAtlasLinks } from "./atlasLinks.js";
import { parkQueueStats, rideQueueStats } from "./queueHistory.js";
import { drivingRoute } from "./routes.js";

export async function enrichItinerary(itinerary) {
  const linked = await addAtlasLinks(itinerary);
  const stops = linked.days.flatMap((d) => d.stops);
  const parkIds = [...new Set(stops.map((s) => s.parkId))];
  const rideIds = [
    ...new Set(stops.flatMap((s) => s.newCoasters.map((c) => c.rideId))),
  ];

  const [parks, parkQueues, rideQueues] = await Promise.all([
    query(
      `SELECT "ID"::int AS id, "Latitude" AS latitude, "Longitude" AS longitude FROM "ThemeParks" WHERE "ID" = ANY($1::bigint[])`,
      [parkIds],
    ),
    parkQueueStats(parkIds),
    rideQueueStats(rideIds),
  ]);
  const coords = new Map(
    parks
      .filter((p) => p.latitude != null && p.longitude != null)
      .map((p) => [p.id, p]),
  );

  const days = await Promise.all(
    linked.days.map(async (day) => {
      const dayStops = day.stops.map((stop) => {
        const c = coords.get(stop.parkId);
        return {
          ...stop,
          latitude: c?.latitude ?? null,
          longitude: c?.longitude ?? null,
          queueSource: parkQueues.has(stop.parkId)
            ? "queue_history"
            : "crowd_estimate",
          newCoasters: stop.newCoasters.map((coaster) => {
            const q = rideQueues.get(coaster.rideId);
            return { ...coaster, typicalWaitMin: q?.typicalWaitMin ?? null };
          }),
        };
      });
      const located = dayStops.filter((s) => s.latitude != null);
      const route = located.length >= 2 ? await drivingRoute(located) : null;
      return { ...day, stops: dayStops, route };
    }),
  );
  // Count the credits from the list itself, so the total always matches what's shown.
  const totalNewCredits = new Set(
    days.flatMap((d) =>
      d.stops.flatMap((s) => s.newCoasters.map((c) => c.rideId)),
    ),
  ).size;
  return { ...linked, days, totalNewCredits };
}
