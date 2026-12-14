import { getRideLogTool } from "./getRideLog.ts";
import { findParksNearTool } from "./findParksNear.ts";
import { getCoastersTool } from "./getCoasters.ts";
import { getTravelTimeTool } from "./getTravelTime.ts";
import { checkOpeningTool } from "./checkOpening.ts";
import { saveItineraryTool, type Itinerary } from "./saveItinerary.ts";

// Tools are built per request so they act for the right user. The userId comes
// from the request, never from Claude. onSave receives the final itinerary.
export function createTools({
  userId,
  onSave,
  maxDays = null,
}: {
  userId: string;
  onSave: (itinerary: Itinerary) => void;
  maxDays?: number | null;
}) {
  return [
    getRideLogTool({ userId }),
    findParksNearTool({ userId }),
    getCoastersTool({ userId }),
    getTravelTimeTool(),
    checkOpeningTool(),
    saveItineraryTool({ onSave, maxDays }),
  ];
}
