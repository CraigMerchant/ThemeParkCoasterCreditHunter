import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";

// Public OSRM demo server by default. It's rate limited and not for heavy
// production use; point OSRM_URL at your own OSRM instance when you deploy.
const OSRM_URL = process.env.OSRM_URL || "https://router.project-osrm.org";
const TIMEOUT_MS = 10000;

const Point = z.object({
  label: z
    .string()
    .min(1)
    .describe(
      'A name for this point, e.g. "Amsterdam Schiphol" or a park name',
    ),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

type LatLon = { latitude: number; longitude: number };

function haversineKm(a: LatLon, b: LatLon) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

type Matrix = (number | null)[][];

async function osrmTable(
  points: LatLon[],
): Promise<{ durations: Matrix; distances: Matrix }> {
  const coords = points.map((p) => `${p.longitude},${p.latitude}`).join(";");
  const res = await fetch(
    `${OSRM_URL}/table/v1/driving/${coords}?annotations=duration,distance`,
    {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!res.ok) throw new Error(`OSRM returned ${res.status}`);
  const body = (await res.json()) as {
    code: string;
    durations: Matrix;
    distances: Matrix;
  };
  if (body.code !== "Ok") throw new Error(`OSRM error: ${body.code}`);
  return body;
}

export function getTravelTimeTool() {
  return betaZodTool({
    name: "get_travel_time",
    description:
      "Gets driving time and road distance between every pair of up to 10 points (a matrix), e.g. the arrival " +
      "airport, a hotel area and candidate parks. Use park coordinates from find_parks_near. " +
      'If the routing service is down, returns straight-line estimates marked "estimated".',
    inputSchema: z.object({
      points: z.array(Point).min(2).max(10),
    }),
    run: async ({ points }) => {
      let source = "osrm";
      let durations: Matrix;
      let distances: Matrix;
      try {
        const table = await osrmTable(points);
        durations = table.durations;
        distances = table.distances;
      } catch {
        // Rough fallback: road distance ~1.3x straight line, ~80 km/h average.
        source = "estimated";
        distances = points.map((a) =>
          points.map((b) => haversineKm(a, b) * 1.3 * 1000),
        );
        durations = distances.map((row) =>
          row.map((m) => ((m ?? 0) / 1000 / 80) * 3600),
        );
      }

      const legs: {
        from: string;
        to: string;
        driveMinutes: number | null;
        distanceKm: number | null;
      }[] = [];
      points.forEach((from, i) => {
        points.forEach((to, j) => {
          if (i === j) return;
          const seconds = durations[i][j];
          const meters = distances[i][j];
          legs.push({
            from: from.label,
            to: to.label,
            driveMinutes: seconds == null ? null : Math.round(seconds / 60),
            distanceKm: meters == null ? null : Math.round(meters / 100) / 10,
          });
        });
      });
      return JSON.stringify({ source, legs });
    },
  });
}
