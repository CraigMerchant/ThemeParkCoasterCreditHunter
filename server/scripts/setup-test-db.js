// Creates (or recreates) an empty test database. Loads db/schema.sql, so it
// works without a copy of the real data:
//
//   npm run test:db:setup
//   npm run test:db:setup -- --from-database   # copy DATABASE_URL's schema instead
//
// The target is TEST_DATABASE_URL (default: DATABASE_URL's server, database
// name + "_test"). It never copies any data.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

const fromDatabase = process.argv.includes("--from-database");
const source = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL;
if (!source) throw new Error("Set DATABASE_URL or TEST_DATABASE_URL");
if (fromDatabase && !process.env.DATABASE_URL)
  throw new Error("--from-database needs DATABASE_URL");

const target = new URL(process.env.TEST_DATABASE_URL || source);
if (!process.env.TEST_DATABASE_URL)
  target.pathname = `${new URL(source).pathname}_test`;
const targetName = target.pathname.slice(1);

// Safety: only ever drop a database whose name ends in _test.
if (
  !targetName.endsWith("_test") ||
  target.toString() === process.env.DATABASE_URL
) {
  throw new Error(
    `Refusing to use "${targetName}" as the test database: its name must end in _test`,
  );
}

const admin = new URL(source);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
await client.query(`DROP DATABASE IF EXISTS "${targetName}"`);
await client.query(`CREATE DATABASE "${targetName}"`);
await client.end();

if (fromDatabase) {
  const schema = execFileSync(
    "pg_dump",
    ["--schema-only", "--no-owner", "--no-privileges", source],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  execFileSync(
    "psql",
    ["--quiet", "--set", "ON_ERROR_STOP=1", target.toString()],
    { input: schema, stdio: ["pipe", "ignore", "inherit"] },
  );
} else {
  const schema = readFileSync(
    new URL("../db/schema.sql", import.meta.url),
    "utf8",
  );
  const db = new pg.Client({ connectionString: target.toString() });
  await db.connect();
  await db.query(schema);
  await db.end();
}

console.log(
  `Test database "${targetName}" is ready (${fromDatabase ? "schema copied from DATABASE_URL" : "db/schema.sql"}, no data).`,
);
