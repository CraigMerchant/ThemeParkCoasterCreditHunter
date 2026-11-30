// Creates (or recreates) an empty test database with the same schema as the
// main one. Copies the schema only, never any data.
//
//   npm run test:db:setup
//
// Uses DATABASE_URL as the source and TEST_DATABASE_URL as the target
// (default: the same server, database name + "_test").
import { execFileSync } from "node:child_process";
import pg from "pg";

const source = process.env.DATABASE_URL;
if (!source) throw new Error("DATABASE_URL is not set");

const target = new URL(process.env.TEST_DATABASE_URL || source);
if (!process.env.TEST_DATABASE_URL)
  target.pathname = `${new URL(source).pathname}_test`;
const targetName = target.pathname.slice(1);

// Safety: only ever drop a database whose name ends in _test.
if (!targetName.endsWith("_test") || target.toString() === source) {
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

const schema = execFileSync(
  "pg_dump",
  ["--schema-only", "--no-owner", "--no-privileges", source],
  {
    maxBuffer: 64 * 1024 * 1024,
  },
);
execFileSync(
  "psql",
  ["--quiet", "--set", "ON_ERROR_STOP=1", target.toString()],
  { input: schema, stdio: ["pipe", "ignore", "inherit"] },
);

console.log(`Test database "${targetName}" is ready (schema only, no data).`);
