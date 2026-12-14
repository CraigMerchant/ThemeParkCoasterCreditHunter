import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { query } from "../../lib/db.ts";
import { assertNotPast } from "../../lib/dates.ts";
import {
  minutesPerCoaster,
  parkQueueStats,
  type ParkQueueStats,
} from "../../lib/queueHistory.ts";

const MAX_DAYS = 21;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

// For each park and day, the best answer we have, in this order:
//   1. ParkSchedules  - published hours (only a few weeks ahead)       -> source "schedule"
//   2. ParkCalendarDays - predicted status with confidence (~12 months) -> source "calendar"
// The matching ParkSeasons row (if any) adds season hours and notes.
// Each day also gets the likely weather (ParkClimateNormals, ~10-year averages
// for that day of the year) and the predicted crowd level (ParkCalendarDays).

// Minutes per coaster (queue + ride + walking) come from the park's recorded
// queue times when it has any, scaled to the day's crowd level, and otherwise
// from a crowd-level guess (see lib/queueHistory.js).

const CROWD_LABELS: Record<number, string> = {
  1: "very quiet",
  2: "very quiet",
  3: "quiet",
  4: "quiet",
  5: "moderate",
  6: "moderate",
  7: "busy",
  8: "busy",
  9: "very busy",
  10: "peak",
};

interface Weather {
  highC: number;
  lowC: number | null;
  rainChancePct: number;
  heavyRainChancePct: number;
  hotDayChancePct: number;
  sunshineHours: number | null;
  windKph: number | null;
  basis: string;
  flags?: string[];
}

// One row of the query below: the day's facts plus its climate columns.
interface OpeningRow {
  parkId: string;
  park: string;
  date: string;
  avgHighC: number | null;
  avgLowC: number | null;
  rainDayPct: number;
  heavyRainDayPct: number;
  hotDayPct: number;
  sunshineHours: number | null;
  windKph: number | null;
  crowdLevel: number | null;
  [key: string]: unknown;
}

function weatherFlags(w: Weather) {
  const flags: string[] = [];
  if (w.rainChancePct >= 50) flags.push("rain likely");
  if (w.heavyRainChancePct >= 15)
    flags.push("heavy rain risk (some coasters may pause)");
  if (w.hotDayChancePct >= 30 || w.highC >= 28) flags.push("hot");
  if (w.highC <= 8) flags.push("cold");
  if (w.windKph != null && w.windKph >= 30)
    flags.push("windy (tall coasters may close in high wind)");
  return flags;
}

function shapeDay(row: OpeningRow, queueStats: Map<number, ParkQueueStats>) {
  const {
    avgHighC,
    avgLowC,
    rainDayPct,
    heavyRainDayPct,
    hotDayPct,
    sunshineHours,
    windKph,
    crowdLevel,
    ...day
  } = row;
  const weather: Weather | null =
    avgHighC == null
      ? null
      : {
          highC: avgHighC,
          lowC: avgLowC,
          rainChancePct: Math.round(rainDayPct),
          heavyRainChancePct: Math.round(heavyRainDayPct),
          hotDayChancePct: Math.round(hotDayPct),
          sunshineHours,
          windKph,
          basis: "climate average for this day of the year",
        };
  if (weather) weather.flags = weatherFlags(weather);
  const parkStats = queueStats.get(Number(day.parkId));
  const estimate = minutesPerCoaster(crowdLevel, parkStats);
  return {
    ...day,
    crowd: {
      level: crowdLevel,
      label: (crowdLevel != null && CROWD_LABELS[crowdLevel]) || "unknown",
      estMinutesPerCoaster: estimate.minutes,
      expectedWaitMin: estimate.expectedWaitMin,
      queueSource: estimate.source,
      ...(parkStats && { coastersWithQueueData: parkStats.coastersWithData }),
    },
    weather,
  };
}

export function checkOpeningTool() {
  return betaZodTool({
    name: "check_opening",
    description:
      `Checks whether parks are open on each day of a date range (up to ${MAX_DAYS} days). ` +
      "Each day has a status: open, closed, likely_open, likely_closed, unknown or private_event; a source " +
      '("schedule" = published hours, "calendar" = prediction with a confidence level); opening hours when known; ' +
      "a predicted crowd level from 1 to 10 with estMinutesPerCoaster (queue + ride + walk) for judging how many " +
      'coasters fit in the day. queueSource says where that came from: "queue_history" (recorded waits at this park, ' +
      'scaled to the day\'s crowd level, with expectedWaitMin) or "crowd_estimate" (a rough guess from the crowd level); ' +
      "and the likely weather from climate averages (high/low, rain chance, heat, wind, " +
      'with flags like "rain likely" or "windy"). Treat likely_open with low confidence as unverified.',
    inputSchema: z.object({
      parkIds: z.array(z.number().int()).min(1).max(20),
      startDate: isoDate,
      endDate: isoDate,
    }),
    run: async ({ parkIds, startDate, endDate }) => {
      assertNotPast(startDate, "startDate");
      const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1;
      if (!(days >= 1 && days <= MAX_DAYS)) {
        throw new Error(
          `endDate must be on or after startDate and the range at most ${MAX_DAYS} days`,
        );
      }

      const rows = await query<OpeningRow>(
        `WITH days AS (
           SELECT p."ID" AS park_id, p."Name" AS park, p."TimeZone" AS tz, d::date AS day
             FROM "ThemeParks" p, generate_series($2::date, $3::date, interval '1 day') d
            WHERE p."ID" = ANY($1::bigint[])
         ),
         sched AS (
           SELECT s."ThemeParkID", s."LocalDate",
                  min(s."OpensAt") AS opens_at, max(s."ClosesAt") AS closes_at
             FROM "ParkSchedules" s
            WHERE s."ThemeParkID" = ANY($1::bigint[]) AND s."LocalDate" BETWEEN $2 AND $3
              AND s."Type" = 'OPERATING'
            GROUP BY 1, 2
         )
         SELECT d.park_id AS "parkId", d.park, to_char(d.day, 'YYYY-MM-DD') AS date,
                CASE WHEN s.opens_at IS NOT NULL THEN 'open' ELSE COALESCE(c."Status", 'unknown') END AS status,
                CASE WHEN s.opens_at IS NOT NULL THEN 'schedule' WHEN c."Status" IS NOT NULL THEN 'calendar' END AS source,
                CASE WHEN s.opens_at IS NOT NULL THEN 'high' ELSE c."Confidence" END AS confidence,
                COALESCE(to_char(s.opens_at AT TIME ZONE COALESCE(d.tz, 'UTC'), 'HH24:MI'),
                         to_char(se."OpensLocal", 'HH24:MI')) AS opens,
                COALESCE(to_char(s.closes_at AT TIME ZONE COALESCE(d.tz, 'UTC'), 'HH24:MI'),
                         to_char(se."ClosesLocal", 'HH24:MI')) AS closes,
                c."CrowdLevel" AS "crowdLevel",
                w."AvgHighC" AS "avgHighC", w."AvgLowC" AS "avgLowC", w."RainDayPct" AS "rainDayPct",
                w."HeavyRainDayPct" AS "heavyRainDayPct", w."HotDayPct" AS "hotDayPct",
                w."SunshineHours" AS "sunshineHours", w."WindKph" AS "windKph",
                se."Notes" AS "seasonNotes", se."Confirmed" AS "seasonConfirmed"
           FROM days d
           LEFT JOIN sched s ON s."ThemeParkID" = d.park_id AND s."LocalDate" = d.day
           LEFT JOIN "ParkCalendarDays" c ON c."ThemeParkID" = d.park_id AND c."LocalDate" = d.day
           LEFT JOIN "ParkClimateNormals" w ON w."ThemeParkID" = d.park_id
                 AND w."DayOfYear" = extract(doy FROM d.day)::smallint
           LEFT JOIN LATERAL (
             SELECT * FROM "ParkSeasons" x
              WHERE x."ThemeParkID" = d.park_id AND d.day BETWEEN x."StartDate" AND x."EndDate"
                AND extract(isodow FROM d.day)::smallint = ANY(x."Weekdays")
              ORDER BY x."Confirmed" DESC, x."StartDate" DESC
              LIMIT 1
           ) se ON true
          ORDER BY d.park, d.day`,
        [parkIds, startDate, endDate],
      );
      const queueStats = await parkQueueStats(parkIds);
      return JSON.stringify({
        days: rows.map((row) => shapeDay(row, queueStats)),
      });
    },
  });
}
