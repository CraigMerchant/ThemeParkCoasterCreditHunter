import { DAY_HOT } from "./db.ts";
import type { Itinerary } from "../../src/agent/tools/saveItinerary.ts";

/** A valid save_itinerary input. */
export function validPlan({
  parkId = 1,
  date = DAY_HOT,
  credits = 2,
} = {}): Itinerary {
  return {
    title: "Test trip",
    summary: "A test plan.",
    startLocation: "Amsterdam",
    totalNewCredits: credits,
    warnings: ["Low-confidence opening day."],
    days: [
      {
        dayNumber: 1,
        date,
        notes: null,
        stops: [
          {
            parkId,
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
  };
}
