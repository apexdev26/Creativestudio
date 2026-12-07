import { and, eq, isNull } from "drizzle-orm";
import { AppShell } from "@/components/layout/app-shell";
import { NAV } from "@/lib/navigation";
import { getPageContext } from "@/server/auth/page";
import { getDb } from "@/server/db/client";
import { roles, userRoles } from "@/server/db/schema";
import { unreadCount } from "@/server/modules/notifications/service";
import { getBranding } from "@/server/modules/branding/service";
import { BrandingProvider } from "@/components/branding/branding";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const page = await getPageContext();
  const { ctx } = page;
  const db = await getDb();
  const [roleRows, unread, brand] = await Promise.all([
    db
      .select({ name: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.companyId))),
    unreadCount(ctx),
    getBranding(ctx.organizationId),
  ]);
  const nav = NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || page.canAnywhere(i.permission)) })).filter(
    (g) => g.items.length > 0,
  );
  // The header shows the branding (app name + company name, set in Settings → Branding).
  const branding = { ...brand, year: new Date().getUTCFullYear() };
  return (
    <BrandingProvider value={branding}>
      <AppShell
        nav={nav}
        user={{ name: ctx.name, email: ctx.email, roles: roleRows.map((r) => r.name) }}
        companies={page.companyOptions}
        selectedCompanyId={page.selectedCompanyId}
        unread={unread}
      >
        {children}
      </AppShell>
    </BrandingProvider>
  );
}
