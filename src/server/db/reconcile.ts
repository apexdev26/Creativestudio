import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { Db } from "./client";

/**
 * One-time bridge between two migration histories.
 *
 * Earlier builds shipped `0010_email_change` + `0011_leonardo_provider`; the current code ships
 * `0010_self_signup` + `0011_email_change_leonardo` instead (same email-change table and Leonardo rule,
 * plus the `pending` user status). Drizzle only applies migrations newer than the last one recorded, so on
 * a database migrated by the earlier build the new 0010 would be skipped and the new 0011 would fail
 * ("email_change_tokens already exists").
 *
 * This runs before migrations: if the database recorded the earlier migrations and not the new ones, it
 * applies their combined effect idempotently and records the new migrations exactly as drizzle would
 * (sha256 of the file + journal timestamp). Fresh databases and databases already on the new history are
 * untouched.
 */
const LEGACY_WHEN = [1796332136055, 1796334612834]; // 0010_email_change, 0011_leonardo_provider
const NEW_TAGS = ["0010_self_signup", "0011_email_change_leonardo"];

type Row = Record<string, unknown>;
const rowsOf = (res: unknown): Row[] => (Array.isArray(res) ? (res as Row[]) : (((res as { rows?: Row[] }).rows ?? []) as Row[]));

export async function reconcileLegacyMigrations(db: Db, migrationsFolder: string) {
  const exists = rowsOf(await db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') as t`))[0]?.t;
  if (!exists) return { reconciled: false };
  const journal = JSON.parse(fs.readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
  const targets = NEW_TAGS.map((tag) => journal.entries.find((e) => e.tag === tag)).filter((e): e is { tag: string; when: number } => Boolean(e));
  if (targets.length !== NEW_TAGS.length) return { reconciled: false };

  const applied = rowsOf(await db.execute(sql`select created_at from drizzle.__drizzle_migrations`)).map((r) => Number(r.created_at));
  const hasLegacy = applied.some((w) => LEGACY_WHEN.includes(w));
  const hasNew = targets.every((t) => applied.includes(t.when));
  if (!hasLegacy || hasNew) return { reconciled: false };

  await db.transaction(async (tx) => {
    // Effects of 0010_email_change / 0011_leonardo_provider (normally already present) and 0010_self_signup.
    await tx.execute(sql.raw(`CREATE TABLE IF NOT EXISTS "email_change_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade,
      "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
      "new_email" text NOT NULL,
      "token_hash" text NOT NULL CONSTRAINT "email_change_tokens_token_hash_unique" UNIQUE,
      "expires_at" timestamp with time zone NOT NULL,
      "used_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL)`));
    await tx.execute(sql.raw(`CREATE INDEX IF NOT EXISTS "email_change_tokens_user_idx" ON "email_change_tokens" USING btree ("user_id")`));
    await tx.execute(sql.raw(`CREATE INDEX IF NOT EXISTS "email_change_tokens_expires_idx" ON "email_change_tokens" USING btree ("expires_at")`));
    await tx.execute(sql.raw(`ALTER TABLE "ai_provider_configs" DROP CONSTRAINT IF EXISTS "ai_provider_key_chk"`));
    await tx.execute(sql.raw(`ALTER TABLE "ai_provider_configs" ADD CONSTRAINT "ai_provider_key_chk" CHECK ("ai_provider_configs"."provider_key" in ('openai','anthropic','gemini','leonardo'))`));
    await tx.execute(sql.raw(`ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_status_chk"`));
    await tx.execute(sql.raw(`ALTER TABLE "users" ADD CONSTRAINT "users_status_chk" CHECK ("users"."status" in ('active','invited','pending','deactivated'))`));
    for (const t of targets) {
      if (applied.includes(t.when)) continue;
      const query = fs.readFileSync(path.join(migrationsFolder, `${t.tag}.sql`)).toString();
      const hash = crypto.createHash("sha256").update(query).digest("hex");
      await tx.execute(sql`insert into drizzle.__drizzle_migrations ("hash", "created_at") values (${hash}, ${t.when})`);
    }
  });
  return { reconciled: true };
}
