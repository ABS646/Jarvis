import { Pool } from "pg";
import { parse } from "pg-connection-string";
import { lookup } from "node:dns/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run PostgreSQL migrations.");
}

// Vercel build workers in this region currently have no IPv6 route.
// Resolve the database host to IPv4 while preserving TLS SNI and verification.
const config = parse(process.env.DATABASE_URL);
if (!config.host) throw new Error("DATABASE_URL must include a database host.");
const ipv4 = await lookup(config.host, { family: 4 });
const ssl = config.ssl === true
  ? { servername: config.host }
  : config.ssl && typeof config.ssl === "object"
    ? { ...config.ssl, servername: config.host }
    : config.ssl;

const pool = new Pool({
  ...config,
  host: ipv4.address,
  ssl,
  connectionTimeoutMillis: 15000,
});

try {
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle-pg" });
  console.log("[db:migrate] PostgreSQL migrations applied successfully.");
} catch (error) {
  const e = error && typeof error === "object" ? error : {};
  const cause = e.cause && typeof e.cause === "object" ? e.cause : {};
  console.error("[db:migrate] PostgreSQL migration failed:", {
    name: e.name,
    code: e.code,
    message: e.message,
    causeName: cause.name,
    causeCode: cause.code,
    causeMessage: cause.message,
    detail: cause.detail ?? e.detail,
    hint: cause.hint ?? e.hint,
    schema: cause.schema ?? e.schema,
    table: cause.table ?? e.table,
    column: cause.column ?? e.column,
    constraint: cause.constraint ?? e.constraint,
  });
  process.exitCode = 1;
} finally {
  await pool.end();
}
