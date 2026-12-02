/**
 * DEMO DATA ONLY. Inserts clearly-labelled demo companies (is_demo = true, "[DEMO]" suffix) so the UI
 * can be explored before real companies are added. Never run against production.
 * Requires first-run setup to have been completed (an organization + Super Administrator).
 */
import "./load-env";
import { and, asc, eq, isNull } from "drizzle-orm";
import { closeDb, getDb } from "@/server/db/client";
import { companies, companyBrandGuidelines, roles, userRoles, users } from "@/server/db/schema";
import { env } from "@/server/config/env";
import { slugify } from "@/lib/utils";

const DEMO = [
  { name: "Demo Homecare Ohio", serviceArea: "Columbus, OH", color: "#0E7490" },
  { name: "Demo Homecare Indiana", serviceArea: "Indianapolis, IN", color: "#7C3AED" },
  { name: "Demo Homecare Texas", serviceArea: "Austin, TX", color: "#B45309" },
];

async function main() {
  if (env().NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
  const db = await getDb();
  const [owner] = await db
    .select({ id: users.id, organizationId: users.organizationId })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.key, "super_admin"), isNull(userRoles.companyId)))
    .orderBy(asc(users.createdAt))
    .limit(1);
  if (!owner) throw new Error("Complete first-run setup at /setup before seeding demo data");

  let created = 0;
  for (const d of DEMO) {
    const name = `${d.name} [DEMO]`;
    const slug = slugify(name);
    const [exists] = await db.select({ id: companies.id }).from(companies).where(and(eq(companies.organizationId, owner.organizationId), eq(companies.slug, slug)));
    if (exists) continue;
    const [c] = await db
      .insert(companies)
      .values({
        organizationId: owner.organizationId,
        name,
        slug,
        industry: "Home care (demo)",
        serviceArea: d.serviceArea,
        description: "Demonstration company created by `npm run db:seed:demo`. Not a real business.",
        targetAudience: "Family caregivers (demo)",
        advertisingObjectives: ["OUTCOME_LEADS"],
        isDemo: true,
        createdBy: owner.id,
      })
      .returning();
    await db.insert(companyBrandGuidelines).values({ organizationId: owner.organizationId, companyId: c!.id, primaryColor: d.color, toneOfVoice: "Warm, trustworthy (demo)" });
    created++;
  }
  console.log(`✔ Demo seed complete: ${created} demo companies created (flagged is_demo).`);
  await closeDb();
}

main().catch((err) => {
  console.error("✖ Seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
