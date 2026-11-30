import pg from "pg";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Tests swap in a single client that's inside a transaction, so fixture rows
// are rolled back after each test.
let client = null;
export function useQueryClient(next) {
  client = next;
}

export async function query(text, params) {
  const { rows } = await (client ?? pool).query(text, params);
  return rows;
}
