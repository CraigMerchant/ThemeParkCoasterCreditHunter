// Driving routes for the map, from OSRM's route service. Falls back to a
// straight line between the points when OSRM can't be reached.
const OSRM_URL = process.env.OSRM_URL || "https://router.project-osrm.org";
const TIMEOUT_MS = 10000;

/**
 * points: [{ latitude, longitude }, ...] in visiting order (2 or more).
 * Returns { source: "osrm" | "straight", coordinates: [[lat, lon], ...] }.
 */
export interface Route {
  source: "osrm" | "straight";
  coordinates: [number, number][];
}

export async function drivingRoute(
  points: { latitude: number; longitude: number }[],
): Promise<Route> {
  const straight: Route = {
    source: "straight",
    coordinates: points.map((p) => [p.latitude, p.longitude]),
  };
  if (points.length < 2) return straight;
  try {
    const coords = points.map((p) => `${p.longitude},${p.latitude}`).join(";");
    const res = await fetch(
      `${OSRM_URL}/route/v1/driving/${coords}?overview=simplified&geometries=geojson`,
      {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) return straight;
    const body = (await res.json()) as {
      code?: string;
      routes?: { geometry?: { coordinates?: [number, number][] } }[];
    };
    const line =
      body.code === "Ok" ? body.routes?.[0]?.geometry?.coordinates : null;
    if (!Array.isArray(line) || line.length < 2) return straight;
    // GeoJSON is [lon, lat]; maps want [lat, lon].
    return {
      source: "osrm",
      coordinates: line.map(([lon, lat]): [number, number] => [lat, lon]),
    };
  } catch {
    return straight;
  }
}
