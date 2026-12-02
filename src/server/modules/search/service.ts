import "server-only";
import type { AuthContext } from "@/server/auth/context";
import { listCompanies } from "@/server/modules/companies/service";
import { listMembers } from "@/server/modules/members/service";
import { can, canAnywhere, getAccess } from "@/server/modules/rbac/access";

/** Global top-bar search across modules the user can access. */
export async function globalSearch(ctx: AuthContext, q: string) {
  const term = q.trim().slice(0, 100);
  if (term.length < 2) return { companies: [], members: [] };
  const access = await getAccess(ctx);
  const [companies, members] = await Promise.all([
    canAnywhere(access, "companies.view") ? listCompanies(ctx, { q: term, pageSize: 6 }).then((r) => r.items) : [],
    can(access, "members.view") ? listMembers(ctx, { q: term }).then((r) => r.slice(0, 6)) : [],
  ]);
  return {
    companies: companies.map((c) => ({ id: c.id, name: c.name, industry: c.industry, href: `/companies/${c.id}` })),
    members: members.map((m) => ({ id: m.id, name: m.name, email: m.email, href: `/team/${m.id}` })),
  };
}
