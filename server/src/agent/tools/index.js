import { getRideLogTool } from "./getRideLog.js";
import { findParksNearTool } from "./findParksNear.js";
import { getCoastersTool } from "./getCoasters.js";
import { getTravelTimeTool } from "./getTravelTime.js";
import { checkOpeningTool } from "./checkOpening.js";
import { saveItineraryTool } from "./saveItinerary.js";

// Tools are built per request so they act for the right user. The userId comes
// from the request, never from Claude. onSave receives the final itinerary.
export function createTools({ userId, onSave, maxDays = null }) {
  return [
    getRideLogTool({ userId }),
    findParksNearTool({ userId }),
    getCoastersTool({ userId }),
    getTravelTimeTool(),
    checkOpeningTool(),
    saveItineraryTool({ onSave, maxDays }),
  ];
}
