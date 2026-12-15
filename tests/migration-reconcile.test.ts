import path from "node:path";
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb, migratePglite } from "@/server/db/client";
import { reconcileLegacyMigrations } from "@/server/db/reconcile";

const DIR = path.join(process.cwd(), "drizzle");
type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => (Array.isArray(r) ? (r as Row[]) : (((r as { rows?: Row[] }).rows ?? []) as Row[]));

describe("legacy migration history (0010_email_change / 0011_leonardo_provider)", () => {
  it("leaves fresh databases alone", async () => {
    const db = await createTestDb();
    await db.execute(sql`reset role`);
    expect(await reconcileLegacyMigrations(db, DIR)).toEqual({ reconciled: false });
  });

  it("upgrades a database migrated by the earlier build without errors", async () => {
    const db = await createTestDb();
    await db.execute(sql`reset role`); // the migration bookkeeping table belongs to the owner role
    // Recreate the earlier build's state: its two migrations recorded, the new ones not, no 'pending' status.
    await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at in (1796243516866, 1796657563136)`);
    await db.execute(sql`insert into drizzle.__drizzle_migrations ("hash", "created_at") values ('legacy-0010', 1796332136055), ('legacy-0011', 1796334612834)`);
    await db.execute(sql.raw(`ALTER TABLE "users" DROP CONSTRAINT "users_status_chk"`));
    await db.execute(sql.raw(`ALTER TABLE "users" ADD CONSTRAINT "users_status_chk" CHECK ("users"."status" in ('active','invited','deactivated'))`));

    // Without the bridge, drizzle would skip the new 0010 and fail on the new 0011.
    await migratePglite(db); // runs the bridge first, then drizzle's migrator
    const recorded = rows(await db.execute(sql`select created_at from drizzle.__drizzle_migrations order by created_at`)).map((r) => Number(r.created_at));
    expect(recorded).toEqual(expect.arrayContaining([1796243516866, 1796657563136]));
    const chk = rows(await db.execute(sql`select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'users_status_chk'`))[0]!.d as string;
    expect(chk).toContain("pending");
    const leo = rows(await db.execute(sql`select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'ai_provider_key_chk'`))[0]!.d as string;
    expect(leo).toContain("leonardo");
    // Idempotent.
    expect(await reconcileLegacyMigrations(db, DIR)).toEqual({ reconciled: false });
    await migratePglite(db);
  });
});
