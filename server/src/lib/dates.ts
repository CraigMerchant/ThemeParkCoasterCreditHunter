// Today's date as YYYY-MM-DD in the server's local time zone.
export function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Throws if a YYYY-MM-DD date is before today. ISO dates compare as strings.
export function assertNotPast(date: string, label = "date") {
  const today = todayIso();
  if (date < today) {
    throw new Error(
      `${label} ${date} is in the past (today is ${today}). Trips are always in the future.`,
    );
  }
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate(); // m is 1-12

/**
 * Turns the month (and optional year) a user named into a concrete date range,
 * always in the future: a month with no year that has already passed this
 * year means next year's. The current month runs from today to its end.
 * Returns null when there's no month, or { start, end, label, year, assumedYear }.
 */
export interface TripWindow {
  start: string;
  end: string;
  label: string;
  year: number;
  assumedYear: boolean;
}

export function resolveTripWindow(
  { month, year }: { month?: number | null; year?: number | null } = {},
  now = new Date(),
): TripWindow | null {
  if (!month || month < 1 || month > 12) return null;
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth() + 1;

  let resolvedYear = year ?? (month >= thisMonth ? thisYear : thisYear + 1);
  // An explicit year that's already past for that month moves forward too.
  if (
    resolvedYear < thisYear ||
    (resolvedYear === thisYear && month < thisMonth)
  ) {
    resolvedYear = month >= thisMonth ? thisYear : thisYear + 1;
  }

  const isCurrentMonth = resolvedYear === thisYear && month === thisMonth;
  return {
    start: isCurrentMonth ? todayIso(now) : iso(resolvedYear, month, 1),
    end: iso(resolvedYear, month, lastDay(resolvedYear, month)),
    label: `${MONTHS[month - 1]} ${resolvedYear}`,
    year: resolvedYear,
    assumedYear: year == null,
  };
}
