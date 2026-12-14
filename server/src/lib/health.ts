import { query } from "./db.ts";

const DB_TIMEOUT_MS = 2000;

// Checks the database answers within DB_TIMEOUT_MS.
export async function checkDatabase() {
  let timer;
  try {
    await Promise.race([
      query("SELECT 1"),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Database check timed out")),
          DB_TIMEOUT_MS,
        );
      }),
    ]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}
