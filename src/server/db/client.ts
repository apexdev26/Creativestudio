import "server-only";
import path from "node:path";
import fs from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { env } from "@/server/config/env";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

type Holder = { db?: Promise<Db>; override?: Db; close?: () => Promise<void> };
const g = globalThis as unknown as { __apexDb?: Holder };
const holder: Holder = (g.__apexDb ??= {});

async function createPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const client = postgres(url, { max: 10, idle_timeout: 20, prepare: false });
  holder.close = () => client.end();
  return drizzle(client, { schema }) as unknown as Db;
}

/**
 * Embedded PGlite for local development. Migrations are applied automatically on startup because
 * a file-backed PGlite can only be opened by one process (so a separate `db:migrate` can't run
 * while the dev server is up). Real Postgres requires the explicit `npm run db:migrate` step.
 */
async function createPglite(dir: string | null): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const client = dir ? new PGlite(dir) : new PGlite();
  holder.close = () => client.close();
  const db = drizzle(client, { schema }) as unknown as Db;
  await migratePglite(db);
  await dropToAppRole(db);
  return db;
}

/**
 * PGlite connects as a superuser, and superusers bypass Row-Level Security. After migrations we switch
 * the (single) connection to an ordinary role so RLS policies are enforced in development and tests
 * exactly as in production (where the app must connect as a non-superuser without BYPASSRLS).
 */
async function dropToAppRole(db: Db) {
  const { sql } = await import("drizzle-orm");
  await db.execute(sql.raw(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apex_app') THEN CREATE ROLE apex_app NOLOGIN; END IF; END $$`));
  await db.execute(sql.raw("GRANT USAGE ON SCHEMA public TO apex_app"));
  await db.execute(sql.raw("GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES ON ALL TABLES IN SCHEMA public TO apex_app"));
  await db.execute(sql.raw("GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO apex_app"));
  await db.execute(sql.raw("SET ROLE apex_app"));
}

/**
 * Whether Row-Level Security actually applies to the current database role. Superusers and BYPASSRLS
 * roles silently ignore policies, so production deployments must use an ordinary role.
 */
export async function rlsStatus(db?: Db): Promise<{ enforced: boolean; role: string; reason?: string }> {
  const { sql } = await import("drizzle-orm");
  const d = db ?? (await getDb());
  const res = await d.execute(
    sql`select current_user as role, r.rolsuper as super, r.rolbypassrls as bypass,
          (select relforcerowsecurity and relrowsecurity from pg_class where relname = 'secret_vault') as forced
        from pg_roles r where r.rolname = current_user`,
  );
  const row = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]))[0] as
    | { role: string; super: boolean; bypass: boolean; forced: boolean | null }
    | undefined;
  if (!row) return { enforced: false, role: "unknown", reason: "role not found" };
  if (row.super) return { enforced: false, role: row.role, reason: "connected as a superuser" };
  if (row.bypass) return { enforced: false, role: row.role, reason: "role has BYPASSRLS" };
  if (!row.forced) return { enforced: false, role: row.role, reason: "RLS not enabled on secret_vault (run migrations)" };
  return { enforced: true, role: row.role };
}

export async function migratePglite(db: Db) {
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { reconcileLegacyMigrations } = await import("./reconcile");
  await reconcileLegacyMigrations(db, MIGRATIONS_DIR);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });
  const { syncPermissionsAndSystemRoles } = await import("@/server/modules/rbac/sync");
  await syncPermissionsAndSystemRoles(db);
}

export async function migratePostgres(db: Db) {
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { reconcileLegacyMigrations } = await import("./reconcile");
  await reconcileLegacyMigrations(db, MIGRATIONS_DIR);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await migrate(db as any, { migrationsFolder: MIGRATIONS_DIR });
  const { syncPermissionsAndSystemRoles } = await import("@/server/modules/rbac/sync");
  await syncPermissionsAndSystemRoles(db);
}

export function getDb(): Promise<Db> {
  if (holder.override) return Promise.resolve(holder.override);
  if (!holder.db) {
    const e = env();
    holder.db = e.DATABASE_URL ? createPostgres(e.DATABASE_URL) : createPglite(path.resolve(e.PGLITE_DIR));
    holder.db.catch(() => (holder.db = undefined));
  }
  return holder.db;
}

/** Create an isolated in-memory database with all migrations applied (tests). */
export async function createTestDb(): Promise<Db> {
  return createPglite(null);
}

/** Test hook: route getDb() to a specific instance. */
export function setDbOverride(db: Db | undefined) {
  holder.override = db;
}

export async function closeDb() {
  await holder.close?.();
  holder.db = undefined;
}

export { schema };
