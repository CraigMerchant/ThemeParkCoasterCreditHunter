// Today's date as YYYY-MM-DD in the server's local time zone.
export function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Throws if a YYYY-MM-DD date is before today. ISO dates compare as strings.
export function assertNotPast(date, label = "date") {
  const today = todayIso();
  if (date < today) {
    throw new Error(
      `${label} ${date} is in the past (today is ${today}). Trips are always in the future.`,
    );
  }
}
