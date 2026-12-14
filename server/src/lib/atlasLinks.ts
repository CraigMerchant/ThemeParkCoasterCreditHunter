import { query } from "./db.ts";
import type { Itinerary } from "../agent/tools/saveItinerary.ts";

// Links into Theme Park Atlas, built from database slugs (never from Claude).
export const ATLAS_BASE_URL = (
  process.env.ATLAS_BASE_URL || "https://themeparkatlas.app"
).replace(/\/$/, "");

export const parkUrl = (parkSlug: string) =>
  `${ATLAS_BASE_URL}/parks/${encodeURIComponent(parkSlug)}`;
export const rideUrl = (parkSlug: string, rideSlug: string) =>
  `${parkUrl(parkSlug)}/rides/${encodeURIComponent(rideSlug)}`;

/**
 * Returns a copy of the itinerary with parkUrl on each stop and url on each
 * coaster. IDs that aren't in the database get null.
 */
export async function addAtlasLinks(itinerary: Itinerary) {
  const stops = itinerary.days.flatMap((d) => d.stops);
  const parkIds = [...new Set(stops.map((s) => s.parkId))];
  const rideIds = [
    ...new Set(stops.flatMap((s) => s.newCoasters.map((c) => c.rideId))),
  ];

  const [parks, rides] = await Promise.all([
    query<{ id: number; slug: string }>(
      `SELECT "ID"::int AS id, "Slug" AS slug FROM "ThemeParks" WHERE "ID" = ANY($1::bigint[])`,
      [parkIds],
    ),
    // Use the ride's own park slug, so a ride listed under the wrong stop still links correctly.
    query<{ id: number; slug: string; parkSlug: string }>(
      `SELECT r."ID"::int AS id, r."Slug" AS slug, p."Slug" AS "parkSlug"
         FROM "Rides" r JOIN "ThemeParks" p ON p."ID" = r."ThemeParksID"
        WHERE r."ID" = ANY($1::bigint[])`,
      [rideIds],
    ),
  ]);
  const parkSlugs = new Map(parks.map((p) => [p.id, p.slug]));
  const rideSlugs = new Map(rides.map((r) => [r.id, r]));

  return {
    ...itinerary,
    days: itinerary.days.map((day) => ({
      ...day,
      stops: day.stops.map((stop) => ({
        ...stop,
        parkUrl: parkSlugs.has(stop.parkId)
          ? parkUrl(parkSlugs.get(stop.parkId)!)
          : null,
        newCoasters: stop.newCoasters.map((c) => {
          const ride = rideSlugs.get(c.rideId);
          return { ...c, url: ride ? rideUrl(ride.parkSlug, ride.slug) : null };
        }),
      })),
    })),
  };
}
