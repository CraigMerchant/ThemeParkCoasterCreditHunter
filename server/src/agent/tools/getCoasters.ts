import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { query } from "../../lib/db.ts";
import { rideQueueStats } from "../../lib/queueHistory.ts";

const THRILL_LEVELS = ["VeryLow", "Low", "Medium", "High", "VeryHigh"];

// How a coaster is classed for the exclude filters:
//   kiddie: RideType says Kiddie or Junior, or ThrillLevel is VeryLow/Low
//   family: RideType says Family (on top of kiddie when excludeFamily is set)
export const KIDDIE_SQL = `(r."RideType" ~* '(kiddie|junior)' OR r."ThrillLevel" IN ('VeryLow', 'Low'))`;
export const FAMILY_SQL = `(r."RideType" ~* 'family')`;

export function getCoastersTool({ userId }: { userId: string }) {
  return betaZodTool({
    name: "get_coasters",
    description:
      "Gets the roller coasters at one or more parks, with stats and whether the user has already ridden each one. " +
      "Filters: only new coasters (default), exclude kiddie/junior coasters, exclude family coasters, minimum thrill level, " +
      "coaster type, minimum height requirement. Only operating coasters are returned unless includeClosed is true. " +
      "Coasters with recorded queue times include queue: typicalWaitMin, peakWaitMin and daysOfData (null when there is no history).",
    inputSchema: z.object({
      parkIds: z
        .array(z.number().int())
        .min(1)
        .max(20)
        .describe("Park IDs from find_parks_near"),
      onlyNew: z
        .boolean()
        .default(true)
        .describe(
          "Skip coasters already in the user's ride log (default true)",
        ),
      excludeKiddie: z
        .boolean()
        .default(false)
        .describe("Exclude kiddie and junior coasters"),
      excludeFamily: z
        .boolean()
        .default(false)
        .describe("Exclude family coasters as well as kiddie ones"),
      minThrillLevel: z.enum(THRILL_LEVELS).optional(),
      coasterType: z.enum(["Steel", "Wooden", "Hybrid"]).optional(),
      minHeightRequirementCm: z
        .number()
        .int()
        .min(0)
        .max(200)
        .optional()
        .describe(
          "Only coasters whose rider height requirement is at least this",
        ),
      includeClosed: z.boolean().default(false),
    }),
    run: async (input) => {
      const minThrillIdx = input.minThrillLevel
        ? THRILL_LEVELS.indexOf(input.minThrillLevel)
        : null;
      const rows = await query(
        `SELECT r."ID" AS "rideId", r."Name" AS name, p."ID" AS "parkId", p."Name" AS park,
                r."RideType" AS "rideType", r."CoasterType" AS "coasterType", r."ThrillLevel" AS "thrillLevel",
                NULLIF(r."MinimumHeight", 0) AS "minHeightCm", m."Name" AS manufacturer,
                r."OpeningYear" AS "openingYear", r."OperatingStatus" AS status,
                d."HeightM"::float AS "heightM", d."MaxSpeedKmh"::float AS "maxSpeedKmh",
                d."Inversions" AS inversions, d."Launches" AS launches,
                (u."RideID" IS NOT NULL) AS ridden,
                ${KIDDIE_SQL} AS "isKiddie", ${FAMILY_SQL} AS "isFamily"
           FROM "Rides" r
           JOIN "ThemeParks" p ON p."ID" = r."ThemeParksID"
           LEFT JOIN "RideDetails" d ON d."RideID" = r."ID"
           LEFT JOIN "Manufacturers" m ON m."ID" = r."ManufacturerID"
           LEFT JOIN "UserRiddenRides" u ON u."RideID" = r."ID" AND u."UserID" = $1
          WHERE r."IsRollercoaster"
            AND r."ThemeParksID" = ANY($2::bigint[])
            AND ($3::boolean OR r."OperatingStatus" = 'Operating')
            AND (NOT $4::boolean OR u."RideID" IS NULL)
            AND (NOT $5::boolean OR NOT ${KIDDIE_SQL})
            AND (NOT $6::boolean OR NOT (${KIDDIE_SQL} OR ${FAMILY_SQL}))
            AND ($7::int IS NULL OR array_position(enum_range(NULL::"ThrillLevel"), r."ThrillLevel") - 1 >= $7)
            AND ($8::text IS NULL OR r."CoasterType"::text = $8)
            AND ($9::int IS NULL OR r."MinimumHeight" >= $9)
          ORDER BY p."Name", r."Name"`,
        [
          userId,
          input.parkIds,
          input.includeClosed,
          input.onlyNew,
          input.excludeKiddie,
          input.excludeFamily,
          minThrillIdx,
          input.coasterType ?? null,
          input.minHeightRequirementCm ?? null,
        ],
      );
      const queues = await rideQueueStats(
        rows.map((r: { rideId: string }) => Number(r.rideId)),
      );
      const coasters = rows.map((r: { rideId: string }) => {
        const q = queues.get(Number(r.rideId));
        return {
          ...r,
          queue: q
            ? {
                typicalWaitMin: q.typicalWaitMin,
                peakWaitMin: q.peakWaitMin,
                daysOfData: q.daysOfData,
              }
            : null,
        };
      });
      return JSON.stringify({ count: coasters.length, coasters });
    },
  });
}
