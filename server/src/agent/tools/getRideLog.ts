import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { query } from "../../lib/db.ts";

export function getRideLogTool({ userId }: { userId: string }) {
  return betaZodTool({
    name: "get_ride_log",
    description:
      "Returns the rides the user has already ridden (their credits), with park and country. " +
      "Use it before planning so only NEW coasters are counted. Defaults to roller coasters only.",
    inputSchema: z.object({
      coastersOnly: z
        .boolean()
        .default(true)
        .describe("Only return roller coasters (default true)"),
    }),
    run: async ({ coastersOnly }) => {
      const rows = await query(
        `SELECT r."ID" AS "rideId", r."Name" AS name, p."ID" AS "parkId", p."Name" AS park,
                p."Country" AS country, r."IsRollercoaster" AS "isCoaster", r."CoasterType" AS "coasterType",
                u."TimesRidden" AS "timesRidden", u."FirstRiddenOn" AS "firstRiddenOn"
           FROM "UserRiddenRides" u
           JOIN "Rides" r ON r."ID" = u."RideID"
           JOIN "ThemeParks" p ON p."ID" = r."ThemeParksID"
          WHERE u."UserID" = $1 AND ($2::boolean IS FALSE OR r."IsRollercoaster")
          ORDER BY p."Name", r."Name"`,
        [userId, coastersOnly],
      );
      return JSON.stringify({ count: rows.length, rides: rows });
    },
  });
}
