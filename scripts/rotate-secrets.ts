/**
 * Encryption key rotation.
 *   1. Generate a new key:        npm run gen:secrets   (copy only ENCRYPTION_KEY)
 *   2. Deploy with:               ENCRYPTION_KEY=<new>  ENCRYPTION_KEY_PREVIOUS=<old>
 *   3. Re-encrypt stored secrets: npm run secrets:rotate -- --dry-run   then   npm run secrets:rotate
 *   4. When it reports 0 remaining and no failures, remove ENCRYPTION_KEY_PREVIOUS and redeploy.
 * With embedded PGlite, stop `npm run dev` first (single-process database).
 */
import "./load-env";
import { closeDb } from "@/server/db/client";
import { rotateSecrets } from "@/server/security/rotation";

const dryRun = process.argv.includes("--dry-run");
rotateSecrets({ dryRun })
  .then(async (r) => {
    console.log(`${dryRun ? "[dry run] " : ""}organizations: ${r.organizations}, vault secrets checked: ${r.vaultChecked}, re-encrypted: ${r.vaultReencrypted}, queued emails re-encrypted: ${r.emailJobsReencrypted}`);
    if (r.failures.length) {
      console.error(`✖ ${r.failures.length} value(s) could not be decrypted with either key:`);
      for (const f of r.failures) console.error(`  - ${f.kind} ${f.id}: ${f.error}`);
      process.exitCode = 1;
    }
    await closeDb();
  })
  .catch(async (e) => {
    console.error("✖", e instanceof Error ? e.message : e);
    await closeDb();
    process.exit(1);
  });
