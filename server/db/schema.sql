-- Credit Hunter database schema.
--
-- The subset of the Theme Park Atlas database that the API reads: parks,
-- rides, ride logs, opening calendars, climate averages and queue history.
-- Used by `npm run test:db:setup`, by docker-compose and by CI.
-- Every table and column here is one the code queries or the tests seed.

CREATE TYPE "ThrillLevel" AS ENUM ('VeryLow', 'Low', 'Medium', 'High', 'VeryHigh');
CREATE TYPE "CoasterType" AS ENUM ('Steel', 'Wooden', 'Hybrid');

CREATE TABLE "ThemeParks" (
  "ID"              bigserial PRIMARY KEY,
  "Name"            text NOT NULL,
  "Slug"            text NOT NULL UNIQUE,
  "City"            text,
  "Country"         text,
  "ParkType"        text,
  "IsSeasonal"      boolean NOT NULL DEFAULT false,
  "TimeZone"        text,
  "Latitude"        double precision,
  "Longitude"       double precision,
  "OperatingStatus" text NOT NULL DEFAULT 'Operating'
);

CREATE TABLE "Manufacturers" (
  "ID"   bigserial PRIMARY KEY,
  "Name" text NOT NULL
);

CREATE TABLE "Rides" (
  "ID"              bigserial PRIMARY KEY,
  "ThemeParksID"    bigint NOT NULL REFERENCES "ThemeParks" ("ID"),
  "Name"            text NOT NULL,
  "Slug"            text NOT NULL,
  "IsRollercoaster" boolean NOT NULL DEFAULT false,
  "RideType"        text,
  "CoasterType"     "CoasterType",
  "ThrillLevel"     "ThrillLevel",
  "MinimumHeight"   integer,
  "ManufacturerID"  bigint REFERENCES "Manufacturers" ("ID"),
  "OpeningYear"     integer,
  "OperatingStatus" text NOT NULL DEFAULT 'Operating',
  UNIQUE ("ThemeParksID", "Slug")
);
CREATE INDEX ON "Rides" ("ThemeParksID");

CREATE TABLE "RideDetails" (
  "RideID"      bigint PRIMARY KEY REFERENCES "Rides" ("ID"),
  "HeightM"     numeric(6, 2),
  "MaxSpeedKmh" numeric(6, 2),
  "Inversions"  integer,
  "Launches"    integer
);

-- A user's ride log. Users live in the Atlas app; only their UUID is kept here.
CREATE TABLE "UserRiddenRides" (
  "UserID"        uuid NOT NULL,
  "RideID"        bigint NOT NULL REFERENCES "Rides" ("ID"),
  "TimesRidden"   integer NOT NULL DEFAULT 1,
  "FirstRiddenOn" date,
  PRIMARY KEY ("UserID", "RideID")
);

-- Published opening hours. Type is OPERATING, EXTRA_HOURS, etc.
CREATE TABLE "ParkSchedules" (
  "ID"          bigserial PRIMARY KEY,
  "ThemeParkID" bigint NOT NULL REFERENCES "ThemeParks" ("ID"),
  "LocalDate"   date NOT NULL,
  "OpensAt"     timestamptz,
  "ClosesAt"    timestamptz,
  "Type"        text NOT NULL
);
CREATE INDEX ON "ParkSchedules" ("ThemeParkID", "LocalDate");

-- Predicted opening status and crowd level (1-10) per park-day.
CREATE TABLE "ParkCalendarDays" (
  "ThemeParkID"  bigint NOT NULL REFERENCES "ThemeParks" ("ID"),
  "LocalDate"    date NOT NULL,
  "Status"       text NOT NULL,
  "CrowdLevel"   smallint,
  "Confidence"   text,
  "ModelVersion" text,
  PRIMARY KEY ("ThemeParkID", "LocalDate")
);

-- Seasons with typical local opening hours. Weekdays are ISO (1 = Monday).
CREATE TABLE "ParkSeasons" (
  "ID"          bigserial PRIMARY KEY,
  "ThemeParkID" bigint NOT NULL REFERENCES "ThemeParks" ("ID"),
  "StartDate"   date NOT NULL,
  "EndDate"     date NOT NULL,
  "Weekdays"    smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  "OpensLocal"  time,
  "ClosesLocal" time,
  "Notes"       text,
  "Confirmed"   boolean NOT NULL DEFAULT false
);
CREATE INDEX ON "ParkSeasons" ("ThemeParkID");

-- Climate averages per park and day of the year.
CREATE TABLE "ParkClimateNormals" (
  "ThemeParkID"     bigint NOT NULL REFERENCES "ThemeParks" ("ID"),
  "DayOfYear"       smallint NOT NULL,
  "YearsUsed"       smallint,
  "AvgHighC"        real,
  "AvgLowC"         real,
  "PrecipMm"        real,
  "RainDayPct"      real,
  "HeavyRainDayPct" real,
  "HotDayPct"       real,
  "SunshineHours"   real,
  "WindKph"         real,
  PRIMARY KEY ("ThemeParkID", "DayOfYear")
);

-- Recorded posted waits: 96 quarter-hour slots per ride per day (NULL when no
-- reading, negative when the ride was closed). Flags mark bad days (jump, stuck).
CREATE TABLE "RideQueueDays" (
  "RideID"    bigint NOT NULL REFERENCES "Rides" ("ID"),
  "LocalDate" date NOT NULL,
  "Waits"     smallint[] NOT NULL,
  "Flags"     integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("RideID", "LocalDate")
);
