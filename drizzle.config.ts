import { defineConfig } from "drizzle-kit";

// Migration generation only needs the schema; dialect is PostgreSQL for both PGlite and real Postgres.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema/index.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
