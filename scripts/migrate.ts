/**
 * Apply SQL migrations in ./drizzle and sync the permission catalogue + system roles.
 * - DATABASE_URL set  → PostgreSQL (run this in CI/CD before each deploy).
 * - DATABASE_URL empty → embedded PGlite in PGLITE_DIR (stop `npm run dev` first; PGlite is single-process).
 */
import "./load-env";
import { closeDb, getDb, migratePostgres } from "@/server/db/client";
import { env } from "@/server/config/env";

async function main() {
  const e = env();
  const db = await getDb(); // PGlite migrates itself on open
  if (e.DATABASE_URL) await migratePostgres(db);
  console.log(`✔ Migrations applied (${e.DATABASE_URL ? "PostgreSQL" : `PGlite at ${e.PGLITE_DIR}`})`);
  await closeDb();
}

main().catch((err) => {
  console.error("✖ Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
