import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { query } from "../../lib/db.ts";
import { KIDDIE_SQL, FAMILY_SQL } from "./getCoasters.ts";

export function findParksNearTool({ userId }: { userId: string }) {
  return betaZodTool({
    name: "find_parks_near",
    description:
      "Lists operating parks within a radius of a point, nearest first, as straight-line distance. " +
      "Each park includes how many operating coasters it has and how many of those are new for the user (not in their ride log). " +
      "Pass the same excludeKiddie/excludeFamily as you will use in get_coasters, so newCoasters counts only coasters you can plan. " +
      "Use coordinates for a city or airport, e.g. Amsterdam is about 52.37, 4.90.",
    inputSchema: z.object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      radiusKm: z
        .number()
        .positive()
        .max(1500)
        .default(250)
        .describe("Search radius in km (default 250)"),
      minNewCoasters: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe("Only parks with at least this many new coasters"),
      limit: z.number().int().min(1).max(100).default(30),
      excludeKiddie: z
        .boolean()
        .default(false)
        .describe("Don't count kiddie and junior coasters"),
      excludeFamily: z
        .boolean()
        .default(false)
        .describe("Don't count family coasters either"),
    }),
    run: async ({
      latitude,
      longitude,
      radiusKm,
      minNewCoasters,
      limit,
      excludeKiddie,
      excludeFamily,
    }) => {
      const rows = await query(
        `WITH parks AS (
           SELECT p.*,
                  6371 * 2 * asin(sqrt(
                    power(sin(radians(p."Latitude" - $1) / 2), 2) +
                    cos(radians($1)) * cos(radians(p."Latitude")) *
                    power(sin(radians(p."Longitude" - $2) / 2), 2)
                  )) AS distance_km
             FROM "ThemeParks" p
            WHERE p."Latitude" IS NOT NULL AND p."OperatingStatus" = 'Operating'
         )
         SELECT p."ID" AS "parkId", p."Name" AS name, p."City" AS city, p."Country" AS country,
                p."ParkType" AS "parkType", p."IsSeasonal" AS "isSeasonal", p."TimeZone" AS "timeZone",
                p."Latitude" AS latitude, p."Longitude" AS longitude,
                round(p.distance_km::numeric, 1)::float AS "distanceKm",
                count(r."ID")::int AS "operatingCoasters",
                count(r."ID") FILTER (WHERE u."RideID" IS NULL)::int AS "newCoasters"
           FROM parks p
           LEFT JOIN "Rides" r ON r."ThemeParksID" = p."ID" AND r."IsRollercoaster" AND r."OperatingStatus" = 'Operating'
                 AND (NOT $7::boolean OR NOT ${KIDDIE_SQL})
                 AND (NOT $8::boolean OR NOT (${KIDDIE_SQL} OR ${FAMILY_SQL}))
           LEFT JOIN "UserRiddenRides" u ON u."RideID" = r."ID" AND u."UserID" = $3
          WHERE p.distance_km <= $4
          GROUP BY p."ID", p."Name", p."City", p."Country", p."ParkType", p."IsSeasonal", p."TimeZone",
                   p."Latitude", p."Longitude", p.distance_km
         HAVING count(r."ID") FILTER (WHERE u."RideID" IS NULL) >= $5
          ORDER BY p.distance_km
          LIMIT $6`,
        [
          latitude,
          longitude,
          userId,
          radiusKm,
          minNewCoasters,
          limit,
          excludeKiddie,
          excludeFamily,
        ],
      );
      return JSON.stringify({ count: rows.length, parks: rows });
    },
  });
}
