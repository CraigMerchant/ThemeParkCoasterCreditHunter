import { useMemo } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Polyline,
  Popup,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// One colour per day, from the Theme Park Atlas palette first.
export const DAY_COLORS = [
  "#24634f",
  "#b0783b",
  "#4f6f9a",
  "#a13e35",
  "#6e5a9a",
  "#2f8a83",
  "#8a5a28",
];
export const dayColor = (index) => DAY_COLORS[index % DAY_COLORS.length];

// Numbered pins drawn in CSS, so no marker images need loading.
function pin(label, color) {
  return L.divIcon({
    className: "trip-pin",
    html: `<span style="background:${color}">${label}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

/**
 * Each day's parks as numbered pins with the day's driving route, plus dashed
 * lines for the moves between days. Coordinates and routes come from the API.
 */
export default function TripMap({ days }) {
  const located = useMemo(
    () =>
      days.map((day, i) => ({
        ...day,
        color: dayColor(i),
        stops: day.stops.filter(
          (s) => s.latitude != null && s.longitude != null,
        ),
      })),
    [days],
  );
  const points = located.flatMap((d) =>
    d.stops.map((s) => [s.latitude, s.longitude]),
  );
  if (points.length === 0) return null;

  const bounds = L.latLngBounds(points).pad(0.2);
  const overnight = located.slice(1).flatMap((day, i) => {
    const prev = located[i].stops.at(-1);
    const next = day.stops[0];
    return prev && next
      ? [
          [
            [prev.latitude, prev.longitude],
            [next.latitude, next.longitude],
          ],
        ]
      : [];
  });

  return (
    <div className="trip-map">
      <MapContainer
        bounds={bounds}
        scrollWheelZoom={false}
        className="trip-map-canvas"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {overnight.map((line, i) => (
          <Polyline
            key={`move-${i}`}
            positions={line}
            pathOptions={{ color: "#71807a", weight: 2, dashArray: "4 6" }}
          />
        ))}
        {located.map((day) =>
          day.route ? (
            <Polyline
              key={`route-${day.dayNumber}`}
              positions={day.route.coordinates}
              pathOptions={{
                color: day.color,
                weight: 4,
                opacity: 0.85,
                dashArray: day.route.source === "osrm" ? null : "8 6",
              }}
            />
          ) : null,
        )}
        {located.flatMap((day) =>
          day.stops.map((stop, s) => (
            <Marker
              key={`${day.dayNumber}-${stop.parkId}`}
              position={[stop.latitude, stop.longitude]}
              icon={pin(
                day.stops.length > 1
                  ? `${day.dayNumber}${String.fromCharCode(97 + s)}`
                  : day.dayNumber,
                day.color,
              )}
            >
              <Popup>
                <strong>
                  {stop.parkUrl ? (
                    <a
                      href={stop.parkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {stop.parkName}
                    </a>
                  ) : (
                    stop.parkName
                  )}
                </strong>
                <br />
                Day {day.dayNumber} · {stop.newCoasters.length} new credit
                {stop.newCoasters.length === 1 ? "" : "s"}
              </Popup>
            </Marker>
          )),
        )}
      </MapContainer>
      <ul className="map-legend">
        {located.map((day) => (
          <li key={day.dayNumber}>
            <span
              className="legend-swatch"
              style={{ background: day.color }}
              aria-hidden="true"
            />
            Day {day.dayNumber}
          </li>
        ))}
        {located.some((d) => d.route?.source === "straight") && (
          <li className="legend-note">Dashed: straight line, no road route</li>
        )}
      </ul>
    </div>
  );
}
