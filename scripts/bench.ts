/**
 * Query benchmark on synthetic, clearly fake data in a throwaway in-memory database (nothing is written
 * to .data/ and no external service is called):
 *   npm run bench            (default scale: 50 companies, 1,000 campaigns, 10,000 ads, ~500k fact rows)
 *   npm run bench -- --small (quick run)
 * Prints the median time of the heaviest read paths so index changes can be compared.
 * PGlite is single-threaded WASM, so absolute numbers are pessimistic versus managed PostgreSQL.
 */
import "./load-env";
import { performance } from "node:perf_hooks";
import { sql } from "drizzle-orm";
import { createTestDb, setDbOverride } from "@/server/db/client";
import { setupOrganization } from "@/server/modules/auth/service";
import { createCompany } from "@/server/modules/companies/service";
import { analyticsBreakdown, analyticsOverview } from "@/server/modules/analytics/service";
import { listCampaigns } from "@/server/modules/meta/queries";
import { getOverview } from "@/server/modules/dashboard/service";
import { listAuditLogs } from "@/server/modules/audit/service";
import { listMedia } from "@/server/modules/media/service";

const small = process.argv.includes("--small");
const explain = process.argv.includes("--explain");
const S = small ? { companies: 10, campaignsPerAccount: 5, adsPerCampaign: 5, campaignDays: 30, adDays: 14, audit: 10_000 } : { companies: 50, campaignsPerAccount: 10, adsPerCampaign: 10, campaignDays: 90, adDays: 30, audit: 100_000 };

async function main() {
  const db = await createTestDb();
  setDbOverride(db);
  const t0 = performance.now();
  const { user } = await setupOrganization({ organizationName: "Bench Org (fake)", name: "Bench Owner", email: "bench@example.invalid", password: "BenchPassword123" }, {});
  const ctx = { userId: user.id, organizationId: user.organizationId, email: user.email, name: user.name };
  const org = user.organizationId;
  for (let i = 0; i < S.companies; i++) await createCompany(ctx, { name: `Bench Company ${i} (fake)` });

  const run = (q: ReturnType<typeof sql>) => db.execute(q);
  await run(sql`insert into meta_connections (organization_id, connection_type, meta_user_id, token_last4) values (${org}, 'system_user', 'bench', '0000')`);
  await run(sql`insert into meta_ad_accounts (organization_id, connection_id, company_id, act_id, name, currency, account_status)
    select ${org}, (select id from meta_connections where organization_id = ${org}), c.id, 'act_' || (1000 + row_number() over () * 2 + k), 'Bench account (fake)', 'USD', 1
    from companies c cross join generate_series(0, 1) k where c.organization_id = ${org}`);
  await run(sql`insert into campaigns (organization_id, company_id, ad_account_id, meta_campaign_id, name, objective, status, effective_status, daily_budget)
    select a.organization_id, a.company_id, a.id, 'c' || a.act_id || '_' || g, 'Bench campaign ' || g, (array['OUTCOME_LEADS','OUTCOME_TRAFFIC','OUTCOME_SALES'])[1 + g % 3], 'ACTIVE', 'ACTIVE', 5000
    from meta_ad_accounts a cross join generate_series(1, ${S.campaignsPerAccount}) g where a.organization_id = ${org}`);
  await run(sql`insert into ad_sets (organization_id, company_id, ad_account_id, campaign_id, meta_campaign_id, meta_ad_set_id, name, status)
    select organization_id, company_id, ad_account_id, id, meta_campaign_id, 's' || meta_campaign_id, 'Bench ad set', 'ACTIVE' from campaigns where organization_id = ${org}`);
  await run(sql`insert into ads (organization_id, company_id, ad_account_id, ad_set_id, meta_ad_set_id, meta_ad_id, meta_creative_id, name, status, effective_status)
    select s.organization_id, s.company_id, s.ad_account_id, s.id, s.meta_ad_set_id, 'a' || s.meta_ad_set_id || '_' || g, 'cr' || s.meta_ad_set_id || '_' || g, 'Bench ad ' || g, 'ACTIVE', 'ACTIVE'
    from ad_sets s cross join generate_series(1, ${S.adsPerCampaign}) g where s.organization_id = ${org}`);
  const metrics = sql`jsonb_build_object('spend', (random()*100)::numeric(10,2), 'impressions', (random()*10000)::int, 'reach', (random()*8000)::int, 'clicks', (random()*300)::int, 'linkClicks', (random()*200)::int, 'leads', (random()*10)::int, 'conversions', (random()*5)::int, 'videoViews', 0)`;
  await run(sql`insert into reporting_snapshots (organization_id, company_id, ad_account_id, level, entity_meta_id, day, metrics)
    select c.organization_id, c.company_id, c.ad_account_id, 'campaign', c.meta_campaign_id, current_date - d, ${metrics}
    from campaigns c cross join generate_series(0, ${S.campaignDays - 1}) d where c.organization_id = ${org}`);
  await run(sql`insert into reporting_snapshots (organization_id, company_id, ad_account_id, level, entity_meta_id, day, metrics)
    select a.organization_id, a.company_id, a.ad_account_id, 'ad', a.meta_ad_id, current_date - d, ${metrics}
    from ads a cross join generate_series(0, ${S.adDays - 1}) d where a.organization_id = ${org}`);
  await run(sql`insert into insight_breakdowns (organization_id, company_id, ad_account_id, campaign_meta_id, day, platform, position, metrics)
    select c.organization_id, c.company_id, c.ad_account_id, c.meta_campaign_id, current_date - d, p.platform, p.position, ${metrics}
    from campaigns c cross join generate_series(0, ${S.adDays - 1}) d
    cross join (values ('facebook','feed'),('facebook','story'),('instagram','stream'),('instagram','reels')) p(platform, position) where c.organization_id = ${org}`);
  await run(sql`insert into audit_logs (organization_id, company_id, user_id, action, entity_type, entity_id, created_at)
    select ${org}, (select id from companies where organization_id = ${org} order by random() limit 1), ${user.id}, 'bench.action', 'bench', g::text, now() - (g || ' seconds')::interval
    from generate_series(1, ${S.audit}) g`);
  // Planner statistics: the dev/test connection runs as the non-owner `apex_app` role (for RLS), and
  // ANALYZE skips tables a role doesn't own. Production gets statistics from autovacuum.
  await run(sql`reset role`);
  await run(sql`analyze`);
  await run(sql`set role apex_app`);
  const counts = await run(sql`select (select count(*) from reporting_snapshots)::int as snapshots, (select count(*) from insight_breakdowns)::int as breakdowns, (select count(*) from ads)::int as ads, (select count(*) from audit_logs)::int as audit`);
  console.log(`Seeded in ${((performance.now() - t0) / 1000).toFixed(1)}s:`, ((counts as unknown as { rows: unknown[] }).rows ?? counts)[0]);

  const cases: [string, () => Promise<unknown>][] = [
    ["analytics overview (30d, totals + prev + daily)", () => analyticsOverview(ctx, { days: 30 })],
    ["analytics breakdown by campaign (30d)", () => analyticsBreakdown(ctx, { days: 30, by: "campaign" })],
    ["analytics breakdown by company (90d)", () => analyticsBreakdown(ctx, { days: 90, by: "company" })],
    ["analytics breakdown by ad (14d)", () => analyticsBreakdown(ctx, { days: 14, by: "ad" })],
    ["analytics breakdown by creative (14d)", () => analyticsBreakdown(ctx, { days: 14, by: "creative" })],
    ["analytics breakdown by placement (14d)", () => analyticsBreakdown(ctx, { days: 14, by: "placement" })],
    ["campaign list with 30d performance", () => listCampaigns(ctx, { days: 30 })],
    ["dashboard overview", () => getOverview(ctx)],
    ["audit log page 1", () => listAuditLogs(ctx, {})],
    ["media library page 1", () => listMedia(ctx, {})],
  ];
  console.log("\nmedian of 3 runs (after 1 warm-up):");
  for (const [name, fn] of cases) {
    await fn();
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const s = performance.now();
      await fn();
      times.push(performance.now() - s);
    }
    times.sort((a, b) => a - b);
    console.log(`  ${times[1]!.toFixed(0).padStart(6)} ms  ${name}`);
  }
  if (explain) {
    const plan = await run(sql`explain analyze select sum((r.metrics->>'spend')::numeric) from reporting_snapshots r where r.organization_id = ${org} and r.level = 'ad' and r.day between current_date - 13 and current_date`);
    console.log("\nEXPLAIN ad-level 14d scan:\n" + (((plan as unknown as { rows: { "QUERY PLAN": string }[] }).rows) ?? []).map((r) => r["QUERY PLAN"]).join("\n"));
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
