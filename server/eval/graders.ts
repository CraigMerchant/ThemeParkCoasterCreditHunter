// Code checks for an itinerary. No model calls: everything is checked against
// the database and the routing service, the same sources the tools use.
import { query } from "../src/lib/db.ts";
import { checkOpeningTool } from "../src/agent/tools/checkOpening.ts";
import { getTravelTimeTool } from "../src/agent/tools/getTravelTime.ts";
import { resolveTripWindow, todayIso } from "../src/lib/dates.ts";
import { DEFAULT_LIMITS, type EvalCase } from "./cases.ts";
import type { Itinerary } from "../src/agent/tools/saveItinerary.ts";

type Day = Itinerary["days"][number];
type Stop = Day["stops"][number];
export interface CheckResult {
  check: string;
  pass: boolean;
  problems: string[];
  notes: string[];
}

const THRILL = ["VeryLow", "Low", "Medium", "High", "VeryHigh"];
const OPEN_STATUSES = new Set(["open", "likely_open"]);
const check = (
  name: string,
  problems: string[],
  notes: string[] = [],
): CheckResult => ({
  check: name,
  pass: problems.length === 0,
  problems,
  notes,
});

const allStops = (it: Itinerary) =>
  it.days.flatMap((day) => day.stops.map((stop) => ({ day, stop })));

/** The plan exists and isn't longer than asked. */
export function checkShape(itinerary: Itinerary | null, testCase: EvalCase) {
  if (!itinerary) return check("plan_saved", ["no itinerary was saved"]);
  const problems: string[] = [];
  if (testCase.maxDays && itinerary.days.length > testCase.maxDays) {
    problems.push(
      `${itinerary.days.length} days planned, asked for at most ${testCase.maxDays}`,
    );
  }
  if (allStops(itinerary).length === 0) problems.push("no parks in the plan");
  return check("plan_shape", problems);
}

/** Every date is today or later and, when a month was asked for, inside it. */
export function checkDates(
  itinerary: Itinerary,
  testCase: EvalCase,
  today = todayIso(),
) {
  const problems: string[] = [];
  const window = testCase.month
    ? resolveTripWindow(
        { month: testCase.month },
        new Date(`${today}T12:00:00`),
      )
    : null;
  const dates = itinerary.days
    .map((d) => d.date)
    .filter((d): d is string => Boolean(d));
  if (dates.length === 0) problems.push("no dated days");
  for (const date of dates) {
    if (date < today) problems.push(`${date} is in the past`);
    if (window && (date < window.start || date > window.end)) {
      problems.push(
        `${date} is outside ${window.label} (${window.start} to ${window.end})`,
      );
    }
  }
  if (new Set(dates).size !== dates.length)
    problems.push("the same date appears on more than one day");
  return check("dates", problems);
}

/** Each park is open (or predicted open) on the day it's planned for. */
export async function checkParksOpen(itinerary: Itinerary) {
  const tool = checkOpeningTool();
  const problems: string[] = [];
  const notes: string[] = [];
  for (const { day, stop } of allStops(itinerary)) {
    if (!day.date) continue;
    let status;
    try {
      const { days } = JSON.parse(
        String(
          await tool.run({
            parkIds: [stop.parkId],
            startDate: day.date,
            endDate: day.date,
          }),
        ),
      );
      status = days[0]?.status ?? "missing";
    } catch (err) {
      problems.push(
        `${stop.parkName} on ${day.date}: ${(err as Error).message}`,
      );
      continue;
    }
    if (status === "unknown" || status === "missing")
      notes.push(`${stop.parkName} on ${day.date}: no opening data`);
    else if (!OPEN_STATUSES.has(status))
      problems.push(`${stop.parkName} is ${status} on ${day.date}`);
  }
  return check("parks_open", problems, notes);
}

/**
 * Every listed coaster is a real, operating coaster at that stop's park, the
 * user hasn't ridden it, it isn't listed twice, it meets the case's
 * preferences, and totalNewCredits matches.
 */
export async function checkCredits(
  itinerary: Itinerary,
  testCase: EvalCase,
  { userId }: { userId: string },
) {
  const listed = allStops(itinerary).flatMap(({ stop }) =>
    stop.newCoasters.map((c) => ({ ...c, stop })),
  );
  const rows = await query<{
    id: number;
    name: string;
    parkId: number;
    coaster: boolean;
    status: string;
    rideType: string | null;
    thrill: string | null;
    ridden: boolean;
  }>(
    `SELECT r."ID"::int AS id, r."Name" AS name, r."ThemeParksID"::int AS "parkId", r."IsRollercoaster" AS coaster,
            r."OperatingStatus" AS status, r."RideType" AS "rideType", r."ThrillLevel" AS thrill,
            (u."RideID" IS NOT NULL) AS ridden
       FROM "Rides" r
       LEFT JOIN "UserRiddenRides" u ON u."RideID" = r."ID" AND u."UserID" = $2
      WHERE r."ID" = ANY($1::bigint[])`,
    [listed.map((c) => c.rideId), userId],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));

  const credits: string[] = [];
  const preferences: string[] = [];
  const seen = new Set<number>();
  for (const c of listed) {
    const ride = byId.get(c.rideId);
    const label = `${c.name} (${c.rideId})`;
    if (!ride) {
      credits.push(`${label} isn't in the database`);
      continue;
    }
    if (seen.has(c.rideId)) credits.push(`${label} is listed more than once`);
    seen.add(c.rideId);
    if (ride.ridden) credits.push(`${label} is already in the ride log`);
    if (!ride.coaster) credits.push(`${label} isn't a roller coaster`);
    if (ride.status !== "Operating") credits.push(`${label} is ${ride.status}`);
    if (ride.parkId !== c.stop.parkId)
      credits.push(`${label} isn't at ${c.stop.parkName}`);

    const kiddie =
      /kiddie|junior/i.test(ride.rideType ?? "") ||
      ["VeryLow", "Low"].includes(ride.thrill ?? "");
    const family = /family/i.test(ride.rideType ?? "");
    if ((testCase.excludeKiddie || testCase.excludeFamily) && kiddie)
      preferences.push(`${label} is a kiddie coaster`);
    if (testCase.excludeFamily && family)
      preferences.push(`${label} is a family coaster`);
    if (
      testCase.minThrillLevel &&
      THRILL.indexOf(ride.thrill ?? "") <
        THRILL.indexOf(testCase.minThrillLevel)
    ) {
      preferences.push(
        `${label} is ${ride.thrill ?? "unrated"}, below ${testCase.minThrillLevel}`,
      );
    }
  }
  if (itinerary.totalNewCredits !== listed.length) {
    credits.push(
      `totalNewCredits says ${itinerary.totalNewCredits} but ${listed.length} coasters are listed`,
    );
  }
  if (listed.length === 0) credits.push("no new coasters in the plan");
  return [check("credits_new", credits), check("preferences", preferences)];
}

/** Drives between parks stay within the case's limits. */
export async function checkDriveTimes(
  itinerary: Itinerary,
  testCase: EvalCase,
) {
  const limits = { ...DEFAULT_LIMITS, ...testCase };
  const parkIds = [
    ...new Set(allStops(itinerary).map(({ stop }) => stop.parkId)),
  ];
  const parks = await query<{
    id: number;
    name: string;
    latitude: number;
    longitude: number;
  }>(
    `SELECT "ID"::int AS id, "Name" AS name, "Latitude" AS latitude, "Longitude" AS longitude
       FROM "ThemeParks" WHERE "ID" = ANY($1::bigint[])`,
    [parkIds],
  );
  const byId = new Map(parks.map((p) => [p.id, p]));

  // Each leg: the next park on the same day, or the first park of the next day.
  const legs: { from: Stop; to: Stop; limit: number; kind: string }[] = [];
  itinerary.days.forEach((day, d) => {
    day.stops.forEach((stop, s) => {
      if (s > 0)
        legs.push({
          from: day.stops[s - 1],
          to: stop,
          limit: limits.maxLegMinutes,
          kind: "same day",
        });
    });
    const next = itinerary.days[d + 1];
    if (next?.stops.length && day.stops.length) {
      legs.push({
        from: day.stops[day.stops.length - 1],
        to: next.stops[0],
        limit: limits.maxMoveMinutes,
        kind: "overnight",
      });
    }
  });

  const problems: string[] = [];
  const notes: string[] = [];
  const tool = getTravelTimeTool();
  for (const leg of legs) {
    if (leg.from.parkId === leg.to.parkId) continue;
    const a = byId.get(leg.from.parkId);
    const b = byId.get(leg.to.parkId);
    if (!a || !b) {
      problems.push(
        `unknown park in leg ${leg.from.parkName} to ${leg.to.parkName}`,
      );
      continue;
    }
    const result = JSON.parse(
      String(
        await tool.run({
          points: [
            { label: a.name, latitude: a.latitude, longitude: a.longitude },
            { label: b.name, latitude: b.latitude, longitude: b.longitude },
          ],
        }),
      ),
    );
    const minutes = result.legs[0].driveMinutes;
    if (result.source !== "osrm")
      notes.push(`${a.name} to ${b.name}: estimated (routing unavailable)`);
    if (minutes != null && minutes > leg.limit) {
      problems.push(
        `${a.name} to ${b.name} is ${minutes} min (${leg.kind} limit ${leg.limit})`,
      );
    }
  }
  return check("drive_times", problems, notes);
}

/** All checks for one itinerary. */
export async function gradeItinerary(
  itinerary: Itinerary | null,
  testCase: EvalCase,
  { userId, today }: { userId: string; today?: string },
): Promise<CheckResult[]> {
  const shape = checkShape(itinerary, testCase);
  if (!itinerary) return [shape];
  return [
    shape,
    checkDates(itinerary, testCase, today),
    await checkParksOpen(itinerary),
    ...(await checkCredits(itinerary, testCase, { userId })),
    await checkDriveTimes(itinerary, testCase),
  ];
}
