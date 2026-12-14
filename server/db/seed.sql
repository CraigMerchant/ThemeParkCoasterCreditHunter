-- Small demo data set for trying Credit Hunter locally (docker compose up).
-- A handful of Benelux and German parks with some of their coasters, a demo
-- ride log, typical seasons and rough climate averages. It's illustrative,
-- not complete or authoritative: the real app reads the Theme Park Atlas data.
--
-- Demo user: 00000000-0000-4000-8000-000000000001 (set DEFAULT_USER_ID to it).

INSERT INTO "Manufacturers" ("ID", "Name") VALUES
  (1, 'Vekoma'), (2, 'Bolliger & Mabillard'), (3, 'Mack Rides'),
  (4, 'Intamin'), (5, 'Great Coasters International'), (6, 'Rocky Mountain Construction');

INSERT INTO "ThemeParks" ("ID", "Name", "Slug", "City", "Country", "ParkType", "IsSeasonal", "TimeZone", "Latitude", "Longitude") VALUES
  (1, 'Efteling', 'efteling', 'Kaatsheuvel', 'Netherlands', 'Theme Park', false, 'Europe/Amsterdam', 51.6500, 5.0436),
  (2, 'Walibi Holland', 'walibi_holland', 'Biddinghuizen', 'Netherlands', 'Theme Park', true, 'Europe/Amsterdam', 52.4386, 5.7656),
  (3, 'Toverland', 'toverland', 'Sevenum', 'Netherlands', 'Theme Park', false, 'Europe/Amsterdam', 51.3972, 5.9847),
  (4, 'Walibi Belgium', 'walibi_belgium', 'Wavre', 'Belgium', 'Theme Park', true, 'Europe/Brussels', 50.7006, 4.5939),
  (5, 'Phantasialand', 'phantasialand', 'Brühl', 'Germany', 'Theme Park', false, 'Europe/Berlin', 50.7997, 6.8794),
  (6, 'Movie Park Germany', 'movie_park_germany', 'Bottrop', 'Germany', 'Theme Park', true, 'Europe/Berlin', 51.6236, 6.9733);
SELECT setval(pg_get_serial_sequence('"ThemeParks"', 'ID'), 6);

INSERT INTO "Rides" ("ID", "ThemeParksID", "Name", "Slug", "IsRollercoaster", "RideType", "CoasterType", "ThrillLevel", "MinimumHeight", "ManufacturerID", "OpeningYear") VALUES
  (1, 1, 'Baron 1898', 'baron_1898', true, 'Dive Coaster', 'Steel', 'High', 132, 2, 2015),
  (2, 1, 'Joris en de Draak', 'joris_en_de_draak', true, 'Wooden Roller Coaster', 'Wooden', 'High', 110, 5, 2010),
  (3, 1, 'Python', 'python', true, 'Looping Coaster', 'Steel', 'High', 120, 1, 1981),
  (4, 1, 'Vogel Rok', 'vogel_rok', true, 'Enclosed Roller Coaster', 'Steel', 'Medium', 120, 1, 1998),
  (5, 1, 'Max & Moritz', 'max_moritz', true, 'Family Roller Coaster', 'Steel', 'Medium', 100, 3, 2020),
  (6, 2, 'Goliath', 'goliath', true, 'Hyper Roller Coaster', 'Steel', 'VeryHigh', 132, 4, 2002),
  (7, 2, 'Untamed', 'untamed', true, 'Hybrid Roller Coaster', 'Hybrid', 'VeryHigh', 120, 6, 2019),
  (8, 2, 'Lost Gravity', 'lost_gravity', true, 'Big Dipper', 'Steel', 'High', 120, 3, 2016),
  (9, 2, 'Speed of Sound', 'speed_of_sound', true, 'Boomerang', 'Steel', 'High', 120, 1, 2000),
  (10, 2, 'Drako', 'drako', true, 'Junior Roller Coaster', 'Steel', 'Low', 100, 1, 2002),
  (11, 3, 'Troy', 'troy', true, 'Wooden Roller Coaster', 'Wooden', 'High', 120, 5, 2007),
  (12, 3, 'Fenix', 'fenix', true, 'Wing Coaster', 'Steel', 'VeryHigh', 130, 2, 2018),
  (13, 3, 'Booster Bike', 'booster_bike', true, 'Launched Roller Coaster', 'Steel', 'High', 120, 1, 2004),
  (14, 3, 'Dwervelwind', 'dwervelwind', true, 'Spinning Coaster', 'Steel', 'Medium', 110, 3, 2012),
  (15, 4, 'Kondaa', 'kondaa', true, 'Hyper Roller Coaster', 'Steel', 'VeryHigh', 130, 4, 2021),
  (16, 4, 'Pulsar', 'pulsar', true, 'Water Coaster', 'Steel', 'High', 120, 3, 2016),
  (17, 4, 'Calamity Mine', 'calamity_mine', true, 'Mine Train', 'Steel', 'Medium', 110, 1, 1992),
  (18, 4, 'Fun Pilot', 'fun_pilot', true, 'Kiddie Roller Coaster', 'Steel', 'VeryLow', 90, 1, 2013),
  (19, 5, 'Taron', 'taron', true, 'Launched Roller Coaster', 'Steel', 'VeryHigh', 130, 4, 2016),
  (20, 5, 'Black Mamba', 'black_mamba', true, 'Inverted Coaster', 'Steel', 'VeryHigh', 140, 2, 2006),
  (21, 5, 'F.L.Y.', 'fly', true, 'Flying Coaster', 'Steel', 'VeryHigh', 130, 1, 2020),
  (22, 5, 'Colorado Adventure', 'colorado_adventure', true, 'Mine Train', 'Steel', 'Medium', 120, 1, 1996),
  (23, 6, 'Star Trek: Operation Enterprise', 'star_trek_operation_enterprise', true, 'Launched Roller Coaster', 'Steel', 'VeryHigh', 130, 3, 2017),
  (24, 6, 'Van Helsing''s Factory', 'van_helsings_factory', true, 'Enclosed Roller Coaster', 'Steel', 'Medium', 120, 2, 2011),
  (25, 6, 'Excalibur', 'excalibur', false, 'Water Ride', NULL, NULL, 100, NULL, 1996);
SELECT setval(pg_get_serial_sequence('"Rides"', 'ID'), 25);

INSERT INTO "RideDetails" ("RideID", "HeightM", "MaxSpeedKmh", "Inversions", "Launches") VALUES
  (1, 30, 90, 2, 0), (6, 46.5, 106, 0, 0), (7, 36, 92, 5, 0), (12, 40, 95, 3, 0),
  (15, 50, 113, 0, 0), (19, 30, 117, 0, 2), (20, 26, 80, 4, 0), (21, 21, 83, 2, 2),
  (23, 40, 90, 3, 2);

-- The demo user has ridden most of Efteling and two Walibi Holland coasters.
INSERT INTO "UserRiddenRides" ("UserID", "RideID", "TimesRidden", "FirstRiddenOn") VALUES
  ('00000000-0000-4000-8000-000000000001', 1, 4, '2022-06-11'),
  ('00000000-0000-4000-8000-000000000001', 2, 2, '2022-06-11'),
  ('00000000-0000-4000-8000-000000000001', 3, 1, '2022-06-11'),
  ('00000000-0000-4000-8000-000000000001', 6, 3, '2023-08-19'),
  ('00000000-0000-4000-8000-000000000001', 9, 1, '2023-08-19');

-- Typical seasons, repeated for the next few years so the demo stays useful.
INSERT INTO "ParkSeasons" ("ThemeParkID", "StartDate", "EndDate", "Weekdays", "OpensLocal", "ClosesLocal", "Notes", "Confirmed")
SELECT p.id, make_date(y, p.start_month, 1), make_date(y, p.end_month, 1) + interval '1 month' - interval '1 day',
       p.weekdays, p.opens::time, p.closes::time, p.notes, false
  FROM (VALUES
    (1, 1, 12, '{1,2,3,4,5,6,7}'::smallint[], '10:00', '18:00', 'Open all year'),
    (2, 4, 10, '{5,6,7}'::smallint[], '10:00', '18:00', 'Weekends and Fridays in spring and autumn, daily in summer'),
    (2, 7, 8, '{1,2,3,4}'::smallint[], '10:00', '18:00', 'Summer weekdays'),
    (3, 3, 10, '{1,2,3,4,5,6,7}'::smallint[], '10:00', '18:00', 'Main season'),
    (4, 4, 10, '{3,6,7}'::smallint[], '10:00', '18:00', 'Main season, selected days'),
    (5, 1, 12, '{1,2,3,4,5,6,7}'::smallint[], '09:00', '18:00', 'Open all year'),
    (6, 4, 10, '{5,6,7}'::smallint[], '10:00', '18:00', 'Main season, weekends and Fridays')
  ) AS p(id, start_month, end_month, weekdays, opens, closes, notes),
  generate_series(extract(year FROM current_date)::int, extract(year FROM current_date)::int + 3) AS y;

-- Rough climate averages for every day of the year: a smooth curve per park
-- that peaks in late July. Illustrative only.
INSERT INTO "ParkClimateNormals" ("ThemeParkID", "DayOfYear", "YearsUsed", "AvgHighC", "AvgLowC", "PrecipMm", "RainDayPct", "HeavyRainDayPct", "HotDayPct", "SunshineHours", "WindKph")
SELECT p."ID", d, 10,
       round((14 + 9 * cos(2 * pi() * (d - 205) / 365.0))::numeric, 1),
       round((6 + 7 * cos(2 * pi() * (d - 205) / 365.0))::numeric, 1),
       2.2, 45 - 8 * cos(2 * pi() * (d - 205) / 365.0), 5,
       greatest(0, 25 * cos(2 * pi() * (d - 205) / 365.0) - 5),
       round((4.5 + 3 * cos(2 * pi() * (d - 175) / 365.0))::numeric, 1),
       round((18 - 4 * cos(2 * pi() * (d - 205) / 365.0))::numeric, 1)
  FROM "ThemeParks" p, generate_series(1, 366) AS d;

-- Predicted opening and crowds for the next 18 months, from the seasons above:
-- busier at weekends and in July and August.
INSERT INTO "ParkCalendarDays" ("ThemeParkID", "LocalDate", "Status", "CrowdLevel", "Confidence", "ModelVersion")
SELECT p."ID", d::date,
       CASE WHEN EXISTS (
              SELECT 1 FROM "ParkSeasons" s
               WHERE s."ThemeParkID" = p."ID" AND d::date BETWEEN s."StartDate" AND s."EndDate"
                 AND extract(isodow FROM d)::smallint = ANY (s."Weekdays"))
            THEN 'likely_open' ELSE 'likely_closed' END,
       least(10, 3 + CASE WHEN extract(isodow FROM d) >= 6 THEN 3 ELSE 0 END
                    + CASE WHEN extract(month FROM d) IN (7, 8) THEN 3 ELSE 0 END),
       'medium', 'demo-seed'
  FROM "ThemeParks" p,
       generate_series(current_date, current_date + interval '18 months', interval '1 day') AS d;
