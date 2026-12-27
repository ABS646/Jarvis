import { Pool } from "pg";
import { lookup } from "node:dns/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run PostgreSQL migrations.");
}

// Vercel build workers in this region currently have no IPv6 route.
// Resolve the database host to IPv4 while preserving TLS SNI and verification.
const parsedUrl = new URL(process.env.DATABASE_URL);
const host = parsedUrl.hostname;
if (!host) throw new Error("DATABASE_URL must include a database host.");
const ipv4 = await lookup(host, { family: 4 });
const sslmode = parsedUrl.searchParams.get("sslmode");
const ssl = sslmode === "disable"
  ? false
  : {
      servername: host,
      rejectUnauthorized: sslmode !== "no-verify",
    };
const config = {
  host: ipv4.address,
  port: Number(parsedUrl.port || 5432),
  database: decodeURIComponent(parsedUrl.pathname.replace(/^\\//, "")),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  ssl,
};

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
