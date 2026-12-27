import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run PostgreSQL migrations.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 15000,
});

try {
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle-pg" });
  console.log("[db:migrate] PostgreSQL migrations applied successfully.");
} catch (error) {
  const e = error && typeof error === "object" ? error : {};
  console.error("[db:migrate] PostgreSQL migration failed:", {
    name: e.name,
    code: e.code,
    message: e.message,
    detail: e.detail,
    hint: e.hint,
    schema: e.schema,
    table: e.table,
    column: e.column,
    constraint: e.constraint,
  });
  process.exitCode = 1;
} finally {
  await pool.end();
}
