// Runs each test inside a transaction on the test database and rolls it back,
// so fixture rows never stick around.
import { pool, useQueryClient } from "../../src/lib/db.js";

export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";

// Far-future dates so "no past dates" checks pass for decades.
export const DAY_HOT = "2099-06-01"; // day of year 152: hot, wet, windy, schedule published
export const DAY_MILD = "2099-06-02"; // day of year 153: mild, predicted likely_closed, very busy
export const DAY_EMPTY = "2099-06-03"; // no calendar data at all

let client;

export async function beginTestTransaction() {
  client = await pool.connect();
  await client.query("BEGIN");
  useQueryClient(client);
  return client;
}

export async function rollbackTestTransaction() {
  await client.query("ROLLBACK");
  useQueryClient(null);
  client.release();
}

export async function closePool() {
  await pool.end();
}

async function insert(table, row) {
  const cols = Object.keys(row);
  const { rows } = await client.query(
    `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
    Object.values(row),
  );
  return rows[0];
}

/** Seeds a small, known world. Returns the ids tests need. */
export async function seed() {
  const park = (name, slug, lat, lon, extra = {}) =>
    insert("ThemeParks", {
      Name: name,
      Slug: slug,
      Latitude: lat,
      Longitude: lon,
      Country: "Netherlands",
      TimeZone: "Europe/Amsterdam",
      ...extra,
    });

  const near = await park("Test Park Near", "test-park-near", 52.4, 4.9); // ~3 km from 52.37, 4.90
  const far = await park("Test Park Far", "test-park-far", 51.0, 4.9); // ~152 km
  const closed = await park(
    "Test Park Closed",
    "test-park-closed",
    52.38,
    4.9,
    { OperatingStatus: "Closed" },
  );

  const ride = (parkRow, name, slug, extra) =>
    insert("Rides", {
      ThemeParksID: parkRow.ID,
      Name: name,
      Slug: slug,
      IsRollercoaster: true,
      ...extra,
    });

  const thriller = await ride(near, "Big Thriller", "big-thriller", {
    RideType: "Hyper Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "VeryHigh",
    MinimumHeight: 140,
  });
  const wood = await ride(near, "Wood Beast", "wood-beast", {
    RideType: "Wooden Roller Coaster",
    CoasterType: "Wooden",
    ThrillLevel: "High",
    MinimumHeight: 120,
  });
  const kiddie = await ride(near, "Little Dipper", "little-dipper", {
    RideType: "Kiddie Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "Low",
    MinimumHeight: 90,
  });
  const family = await ride(near, "Family Flyer", "family-flyer", {
    RideType: "Family Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "Medium",
    MinimumHeight: 100,
  });
  const lowThrill = await ride(near, "Gentle Loop", "gentle-loop", {
    RideType: "Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "Low",
    MinimumHeight: 0,
  });
  const removed = await ride(near, "Old Timer", "old-timer", {
    RideType: "Roller Coaster",
    CoasterType: "Wooden",
    ThrillLevel: "High",
    OperatingStatus: "Removed",
  });
  const carousel = await ride(near, "Carousel", "carousel", {
    IsRollercoaster: false,
    RideType: "Carousel",
  });
  const farCoaster = await ride(far, "Far Flyer", "far-flyer", {
    RideType: "Launched Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "High",
    MinimumHeight: 130,
  });
  await ride(closed, "Ghost Coaster", "ghost-coaster", {
    RideType: "Roller Coaster",
    CoasterType: "Steel",
    ThrillLevel: "High",
  });

  await insert("RideDetails", {
    RideID: thriller.ID,
    HeightM: 60,
    MaxSpeedKmh: 120,
    Inversions: 0,
  });

  // The user has ridden Big Thriller (a coaster) and the carousel (not a coaster).
  await insert("UserRiddenRides", {
    UserID: USER_ID,
    RideID: thriller.ID,
    TimesRidden: 3,
    FirstRiddenOn: "2024-07-01",
  });
  await insert("UserRiddenRides", { UserID: USER_ID, RideID: carousel.ID });
  // Someone else's log must never leak into the user's.
  await insert("UserRiddenRides", { UserID: OTHER_USER_ID, RideID: wood.ID });

  // Opening data for the near park.
  await insert("ParkSchedules", {
    ThemeParkID: near.ID,
    LocalDate: DAY_HOT,
    OpensAt: `${DAY_HOT}T08:00:00Z`,
    ClosesAt: `${DAY_HOT}T16:00:00Z`,
    Type: "OPERATING",
  });
  await insert("ParkSchedules", {
    ThemeParkID: near.ID,
    LocalDate: DAY_HOT,
    OpensAt: `${DAY_HOT}T07:00:00Z`,
    ClosesAt: `${DAY_HOT}T08:00:00Z`,
    Type: "EXTRA_HOURS",
  });
  const calendar = (day, status, crowd, confidence) =>
    insert("ParkCalendarDays", {
      ThemeParkID: near.ID,
      LocalDate: day,
      Status: status,
      CrowdLevel: crowd,
      Confidence: confidence,
      ModelVersion: "test",
    });
  await calendar(DAY_HOT, "likely_open", 3, "low");
  await calendar(DAY_MILD, "likely_closed", 9, "medium");
  await insert("ParkSeasons", {
    ThemeParkID: near.ID,
    StartDate: "2099-05-01",
    EndDate: "2099-09-30",
    Weekdays: [1, 2, 3, 4, 5, 6, 7],
    Notes: "Test summer season",
    Confirmed: false,
  });

  const climate = (doy, values) =>
    insert("ParkClimateNormals", {
      ThemeParkID: near.ID,
      DayOfYear: doy,
      YearsUsed: 10,
      ...values,
    });
  await climate(152, {
    AvgHighC: 30,
    AvgLowC: 18,
    PrecipMm: 6,
    RainDayPct: 60,
    HeavyRainDayPct: 20,
    HotDayPct: 50,
    SunshineHours: 6,
    WindKph: 35,
  });
  await climate(153, {
    AvgHighC: 20,
    AvgLowC: 11,
    PrecipMm: 1,
    RainDayPct: 20,
    HeavyRainDayPct: 2,
    HotDayPct: 0,
    SunshineHours: 9,
    WindKph: 12,
  });

  const id = (row) => Number(row.ID);
  return {
    parks: { near: id(near), far: id(far), closed: id(closed) },
    rides: {
      thriller: id(thriller),
      wood: id(wood),
      kiddie: id(kiddie),
      family: id(family),
      lowThrill: id(lowThrill),
      removed: id(removed),
      carousel: id(carousel),
      farCoaster: id(farCoaster),
    },
  };
}

// 96 quarter-hour slots: `value` from 10:00 for `slots` slots, `closed` before
// and after opening, NULL overnight.
function waits(value, slots = 32, closed = -1) {
  const day = Array(96).fill(null);
  for (let i = 36; i < 44; i++) day[i] = closed;
  for (let i = 40; i < 40 + slots; i++) day[i] = value;
  return day;
}

/**
 * Recorded queue times for Wood Beast at the near park: one day at 20 min
 * (crowd 4), one at 40 min (crowd 6), and a flagged "stuck" day at 300 min
 * that must be ignored. Typical wait 30, history crowd 5.
 */
export async function seedQueueHistory(ids) {
  const recent = async (daysAgo) =>
    (
      await client.query(
        `SELECT to_char(current_date - $1::int, 'YYYY-MM-DD') AS d`,
        [daysAgo],
      )
    ).rows[0].d;
  const [d1, d2, d3] = [await recent(10), await recent(11), await recent(12)];
  await insert("RideQueueDays", {
    RideID: ids.rides.wood,
    LocalDate: d1,
    Waits: waits(20),
  });
  await insert("RideQueueDays", {
    RideID: ids.rides.wood,
    LocalDate: d2,
    Waits: waits(40, 32, -2),
  });
  await insert("RideQueueDays", {
    RideID: ids.rides.wood,
    LocalDate: d3,
    Waits: waits(300),
    Flags: 2,
  });
  for (const [day, crowd] of [
    [d1, 4],
    [d2, 6],
    [d3, 10],
  ]) {
    await insert("ParkCalendarDays", {
      ThemeParkID: ids.parks.near,
      LocalDate: day,
      Status: "open",
      CrowdLevel: crowd,
      Confidence: "high",
      ModelVersion: "test",
    });
  }
}
