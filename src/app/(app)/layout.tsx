import { and, eq, isNull } from "drizzle-orm";
import { AppShell } from "@/components/layout/app-shell";
import { NAV } from "@/lib/navigation";
import { getPageContext } from "@/server/auth/page";
import { getDb } from "@/server/db/client";
import { organizations, roles, userRoles } from "@/server/db/schema";
import { unreadCount } from "@/server/modules/notifications/service";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const page = await getPageContext();
  const { ctx } = page;
  const db = await getDb();
  const [[org], roleRows, unread] = await Promise.all([
    db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.organizationId)),
    db
      .select({ name: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.companyId))),
    unreadCount(ctx),
  ]);
  const nav = NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || page.canAnywhere(i.permission)) })).filter(
    (g) => g.items.length > 0,
  );
  return (
    <AppShell
      nav={nav}
      user={{ name: ctx.name, email: ctx.email, roles: roleRows.map((r) => r.name) }}
      orgName={org?.name ?? ""}
      companies={page.companyOptions}
      selectedCompanyId={page.selectedCompanyId}
      unread={unread}
    >
      {children}
    </AppShell>
  );
}
