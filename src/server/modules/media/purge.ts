import "server-only";
import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { mediaLibrary } from "@/server/db/schema";
import { env } from "@/server/config/env";
import { storage } from "@/server/modules/storage";
import { recordAudit } from "@/server/modules/audit/service";
import { log } from "@/server/observability";

/**
 * Permanently remove media that was soft-deleted more than MEDIA_PURGE_DAYS ago (default 30; 0 = never).
 *
 * A file is only purged when nothing can still need it:
 *  - no creative asset references it (any creative version, deleted or not — approval history keeps them);
 *  - no newer version rows hang off it (versions are purged first, roots in a later run);
 *  - no ad draft refers to it (feed/story image ids inside the draft JSON);
 *  - no other media row shares its storage key.
 * The stored object is deleted first and the row second, so a storage failure leaves a soft-deleted row
 * that is retried next run (never a live row pointing at a missing file). Runs from the worker; audited
 * per organization with no actor.
 */
export async function purgeDeletedMedia(opts: { now?: Date; limit?: number } = {}) {
  const days = env().MEDIA_PURGE_DAYS;
  if (days <= 0) return { purged: 0, failed: 0 };
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - days * 86400_000);
  const db = await getDb();
  const candidates = await db
    .select({ id: mediaLibrary.id, organizationId: mediaLibrary.organizationId, companyId: mediaLibrary.companyId, storageKey: mediaLibrary.storageKey, filename: mediaLibrary.filename, sizeBytes: mediaLibrary.sizeBytes })
    .from(mediaLibrary)
    .where(
      and(
        isNotNull(mediaLibrary.deletedAt),
        lt(mediaLibrary.deletedAt, cutoff),
        sql`not exists (select 1 from creative_assets ca where ca.media_id = ${mediaLibrary.id})`,
        sql`not exists (select 1 from media_library child where child.root_id = ${mediaLibrary.id})`,
        sql`not exists (select 1 from ad_drafts d where d.ad->>'feedMediaId' = ${mediaLibrary.id}::text or d.ad->>'storyMediaId' = ${mediaLibrary.id}::text)`,
        sql`not exists (select 1 from media_library other where other.storage_key = ${mediaLibrary.storageKey} and other.id <> ${mediaLibrary.id})`,
      ),
    )
    .limit(opts.limit ?? 200);

  let purged = 0;
  let failed = 0;
  const perOrg = new Map<string, { count: number; bytes: number }>();
  for (const m of candidates) {
    try {
      await storage().delete(m.storageKey);
      const gone = await db
        .delete(mediaLibrary)
        .where(and(eq(mediaLibrary.id, m.id), isNotNull(mediaLibrary.deletedAt)))
        .returning({ id: mediaLibrary.id });
      if (!gone.length) continue;
      purged++;
      const s = perOrg.get(m.organizationId) ?? { count: 0, bytes: 0 };
      s.count++;
      s.bytes += m.sizeBytes;
      perOrg.set(m.organizationId, s);
    } catch (e) {
      failed++;
      log("warn", "media purge failed for one file; will retry", { mediaId: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  for (const [organizationId, s] of perOrg) {
    await recordAudit(null, { organizationId, action: "media.purge", entityType: "media", newValue: { files: s.count, bytes: s.bytes, olderThanDays: days } });
  }
  return { purged, failed };
}
