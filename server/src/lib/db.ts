import pg from "pg";

/** Anything with pg's query(): the pool, or one client in a test transaction. */
export type Queryable = Pick<pg.Pool, "query">;

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Tests swap in a single client that's inside a transaction, so fixture rows
// are rolled back after each test.
let client: Queryable | null = null;
export function useQueryClient(next: Queryable | null) {
  client = next;
}

// Rows come back untyped; callers say what shape they expect.
export async function query<Row = any>(
  text: string,
  params?: unknown[],
): Promise<Row[]> {
  const { rows } = await (client ?? pool).query(text, params);
  return rows as Row[];
}
