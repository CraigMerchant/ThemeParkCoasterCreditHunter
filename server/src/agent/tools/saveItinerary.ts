import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import { assertNotPast } from "../../lib/dates.ts";
import { strictSchema } from "../../lib/strictSchema.ts";

export const ItinerarySchema = z.object({
  title: z
    .string()
    .describe('Short title, e.g. "4 days of new credits from Amsterdam"'),
  summary: z.string().describe("Two or three sentences on the plan"),
  startLocation: z.string(),
  totalNewCredits: z.number().int().min(0),
  days: z
    .array(
      z.object({
        dayNumber: z.number().int().min(1),
        date: z
          .string()
          .nullable()
          .describe("YYYY-MM-DD, or null if the user gave no exact dates"),
        stops: z.array(
          z.object({
            parkId: z.number().int(),
            parkName: z.string(),
            openingStatus: z
              .string()
              .describe("From check_opening, e.g. open or likely_open"),
            openingConfidence: z.string().nullable(),
            hours: z
              .string()
              .nullable()
              .describe('e.g. "10:00-18:00", or null if unknown'),
            driveMinutesFromPrevious: z.number().int().nullable(),
            conditions: z.object({
              crowdLevel: z.number().int().min(1).max(10).nullable(),
              crowdLabel: z
                .string()
                .nullable()
                .describe("e.g. quiet, busy, peak"),
              highC: z.number().nullable(),
              lowC: z.number().nullable(),
              rainChancePct: z.number().nullable(),
              summary: z
                .string()
                .describe(
                  'One line on what the day will likely be like, e.g. "Mild, 18°C, 40% chance of rain, busy Saturday"',
                ),
            }),
            rideAll: z.object({
              verdict: z
                .enum(["comfortable", "tight", "unlikely"])
                .describe("Can the user ride all the new coasters here today?"),
              estMinutesNeeded: z.number().int().nullable(),
              note: z
                .string()
                .describe("Why, and what to prioritise if it is tight"),
            }),
            newCoasters: z.array(
              z.object({ rideId: z.number().int(), name: z.string() }),
            ),
          }),
        ),
        notes: z.string().nullable(),
      }),
    )
    .min(1),
  warnings: z
    .array(z.string())
    .describe("Unverified opening days, long drives, data gaps"),
});

/** The plan exactly as Claude saves it. */
export type Itinerary = z.infer<typeof ItinerarySchema>;

// Captures the final plan. For now it is returned in the API response rather
// than written to the database.
// maxDays: the trip length the user asked for, when known. Longer plans are
// sent back to Claude to trim rather than saved.
export function saveItineraryTool({
  onSave,
  maxDays = null,
}: {
  onSave: (itinerary: Itinerary) => void;
  maxDays?: number | null;
}) {
  const tool = betaZodTool({
    name: "save_itinerary",
    description:
      "Saves the final trip plan as structured JSON. Call it exactly once, after the plan is complete, " +
      "using only park and ride IDs that came from the other tools. Fill in every field; use null where a " +
      "value is unknown (a date, hours, drive time, a weather figure).",
    inputSchema: ItinerarySchema,
    run: async (itinerary) => {
      if (maxDays && itinerary.days.length > maxDays) {
        throw new Error(
          `The user asked for a ${maxDays}-day trip but the plan has ${itinerary.days.length} days. ` +
            `Plan exactly the days asked for (no extra travel or empty days) and save again.`,
        );
      }
      for (const day of itinerary.days) {
        if (day.date) assertNotPast(day.date, `Day ${day.dayNumber} date`);
      }
      onSave(itinerary);
      return JSON.stringify({
        saved: true,
        totalNewCredits: itinerary.totalNewCredits,
      });
    },
  });
  // Strict tool use: the API guarantees the input has every field, with the
  // right types, so the plan isn't rejected on the first try. The full Zod
  // schema (with its number and length limits) still validates it in parse().
  const { input_schema } = tool as typeof tool & {
    input_schema: Record<string, unknown>;
  };
  return {
    ...tool,
    strict: true,
    input_schema: strictSchema(input_schema),
  } as BetaRunnableTool<Itinerary>;
}
