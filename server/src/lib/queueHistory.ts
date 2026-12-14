import { query } from "./db.ts";

// Queue estimates from RideQueueDays: 96 quarter-hour slots per ride per local
// day, where 0..600 is the posted standby wait in minutes, -1 closed,
// -2 temporarily down, -3 refurbishment and NULL no reading.

// Only recent history, and never days flagged as a jump (1) or stuck (2) feed.
export const HISTORY_DAYS = 120;
const BAD_DAY_FLAGS = 1 | 2;

// Time on top of the wait: riding, exiting and walking to the next coaster.
export const RIDE_AND_WALK_MINUTES = 10;

// How far the crowd level is allowed to stretch or shrink a historical wait.
const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;

/**
 * Per ride: the typical posted wait (average over the open slots of each day,
 * then over days), the typical daily peak, how many days of data, and the
 * average predicted crowd level on those days.
 * Returns Map(rideId -> stats). Rides without usable history are left out.
 */
export interface RideQueueStats {
  rideId: number;
  typicalWaitMin: number;
  peakWaitMin: number;
  daysOfData: number;
  avgCrowdLevel: number | null;
}
export interface ParkQueueStats {
  typicalWaitMin: number;
  avgCrowdLevel: number | null;
  coastersWithData: number;
}

export async function rideQueueStats(
  rideIds: number[],
): Promise<Map<number, RideQueueStats>> {
  if (rideIds.length === 0) return new Map();
  const rows = await query<RideQueueStats>(
    `WITH day_stats AS (
       SELECT q."RideID", q."LocalDate", r."ThemeParksID" AS park_id,
              avg(w.v) AS avg_wait, max(w.v) AS peak_wait
         FROM "RideQueueDays" q
         JOIN "Rides" r ON r."ID" = q."RideID"
         CROSS JOIN LATERAL unnest(q."Waits") AS w(v)
        WHERE q."RideID" = ANY($1::bigint[])
          AND q."LocalDate" >= current_date - $2::int
          AND (q."Flags" & $3) = 0
          AND w.v >= 0
        GROUP BY 1, 2, 3
     )
     SELECT d."RideID"::int AS "rideId",
            round(avg(d.avg_wait))::int AS "typicalWaitMin",
            round(avg(d.peak_wait))::int AS "peakWaitMin",
            count(*)::int AS "daysOfData",
            avg(c."CrowdLevel")::float AS "avgCrowdLevel"
       FROM day_stats d
       LEFT JOIN "ParkCalendarDays" c ON c."ThemeParkID" = d.park_id AND c."LocalDate" = d."LocalDate"
      GROUP BY d."RideID"`,
    [rideIds, HISTORY_DAYS, BAD_DAY_FLAGS],
  );
  return new Map(rows.map((r) => [r.rideId, r]));
}

/**
 * Per park: the same figures averaged over its operating coasters that have
 * history. Returns Map(parkId -> { typicalWaitMin, avgCrowdLevel, coastersWithData }).
 */
export async function parkQueueStats(
  parkIds: number[],
): Promise<Map<number, ParkQueueStats>> {
  if (parkIds.length === 0) return new Map();
  const coasters = await query<{ id: number; parkId: number }>(
    `SELECT "ID"::int AS id, "ThemeParksID"::int AS "parkId"
       FROM "Rides"
      WHERE "ThemeParksID" = ANY($1::bigint[]) AND "IsRollercoaster" AND "OperatingStatus" = 'Operating'`,
    [parkIds],
  );
  const stats = await rideQueueStats(coasters.map((c) => c.id));
  const byPark = new Map<number, { waits: number[]; crowds: number[] }>();
  for (const c of coasters) {
    const s = stats.get(c.id);
    if (!s) continue;
    const entry = byPark.get(c.parkId) ?? { waits: [], crowds: [] };
    entry.waits.push(s.typicalWaitMin);
    if (s.avgCrowdLevel != null) entry.crowds.push(s.avgCrowdLevel);
    byPark.set(c.parkId, entry);
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return new Map(
    [...byPark].map(([parkId, e]) => [
      parkId,
      {
        typicalWaitMin: Math.round(mean(e.waits)),
        avgCrowdLevel: e.crowds.length ? mean(e.crowds) : null,
        coastersWithData: e.waits.length,
      },
    ]),
  );
}

// The crowd-level guess used when there's no queue history (minutes per
// coaster, including the ride and walking).
export function crowdEstimateMinutes(crowdLevel: number | null) {
  if (crowdLevel == null) return 35;
  if (crowdLevel <= 3) return 15;
  if (crowdLevel <= 5) return 25;
  if (crowdLevel <= 7) return 40;
  if (crowdLevel <= 8) return 55;
  return 75;
}

/**
 * A historical wait adjusted to a day's crowd level: busier than the history
 * days means longer, quieter means shorter, within MIN_SCALE..MAX_SCALE.
 */
export function scaleWait(
  typicalWaitMin: number,
  historyCrowd: number | null,
  targetCrowd: number | null,
) {
  if (historyCrowd == null || targetCrowd == null || historyCrowd <= 0)
    return typicalWaitMin;
  const scale = Math.min(
    MAX_SCALE,
    Math.max(MIN_SCALE, targetCrowd / historyCrowd),
  );
  return Math.round(typicalWaitMin * scale);
}

const roundTo5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

/**
 * Minutes per coaster for a park-day, and where the number came from:
 * "queue_history" when the park has recorded waits, else "crowd_estimate".
 */
export function minutesPerCoaster(
  crowdLevel: number | null,
  parkStats: ParkQueueStats | null | undefined,
) {
  if (parkStats) {
    const wait = scaleWait(
      parkStats.typicalWaitMin,
      parkStats.avgCrowdLevel,
      crowdLevel,
    );
    return {
      minutes: roundTo5(wait + RIDE_AND_WALK_MINUTES),
      source: "queue_history",
      expectedWaitMin: wait,
    };
  }
  return {
    minutes: crowdEstimateMinutes(crowdLevel),
    source: "crowd_estimate",
    expectedWaitMin: null,
  };
}
