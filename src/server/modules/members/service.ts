import "server-only";
import { and, asc, eq, ilike, inArray, isNull, or, type SQL } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { companies, companyMembers, emailChangeTokens, invitations, roles, userRoles, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize, authorizeAnywhere, can, canAccessCompany, getAccess, loadAccessProfile } from "@/server/modules/rbac/access";
import { assertCanGrant, loadRoles, otherActiveSuperAdmins } from "@/server/modules/rbac/roles";
import { recordAudit } from "@/server/modules/audit/service";
import { notify } from "@/server/modules/notifications/service";
import { emailAvailable, queueEmail, renderEmail } from "@/server/modules/email/service";
import { APP_NAME_TOKEN } from "@/lib/branding";
import { revokeUserSessions } from "@/server/modules/auth/service";
import { generateToken, hashToken } from "@/server/security/tokens";
import { env } from "@/server/config/env";
import { AppError, badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import {
  assignCompanySchema,
  inviteMemberSchema,
  memberListQuerySchema,
  unassignCompanySchema,
  updateMemberSchema,
} from "@/lib/validation/member";

const INVITE_TTL_DAYS = 7;

/** Never return password hashes, lockout counters etc. */
function toMemberDTO(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    status: u.status,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

async function loadMemberOrThrow(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [u] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.organizationId, ctx.organizationId), isNull(users.deletedAt)));
  if (!u) throw notFound("Member");
  return u;
}

/** Org members with roles and company assignments. Company badges are filtered to what the viewer can see. */
export async function listMembers(ctx: AuthContext, rawQuery: unknown = {}) {
  const q = memberListQuerySchema.parse(rawQuery ?? {});
  const access = await authorizeAnywhere(ctx, "members.view");
  const db = await getDb();
  const conds: SQL[] = [eq(users.organizationId, ctx.organizationId), isNull(users.deletedAt)];
  if (q.status !== "all") conds.push(eq(users.status, q.status));
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(or(ilike(users.name, like), ilike(users.email, like))!);
  }
  if (q.companyId) {
    if (!canAccessCompany(access, q.companyId)) return [];
    const ids = db.select({ id: companyMembers.userId }).from(companyMembers).where(eq(companyMembers.companyId, q.companyId));
    conds.push(inArray(users.id, ids));
  }
  // Without org-wide member visibility, only show colleagues who share at least one company.
  if (!access.orgPermissions.has("members.view") && !access.accessAll) {
    const shared = db
      .select({ id: companyMembers.userId })
      .from(companyMembers)
      .where(inArray(companyMembers.companyId, [...access.memberCompanyIds, "00000000-0000-0000-0000-000000000000"]));
    conds.push(inArray(users.id, shared));
  }
  const rows = await db.select().from(users).where(and(...conds)).orderBy(asc(users.name));
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [roleRows, companyRows] = await Promise.all([
    db
      .select({ userId: userRoles.userId, roleId: roles.id, roleName: roles.name, roleKey: roles.key, companyId: userRoles.companyId })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, ids)),
    db
      .select({ userId: companyMembers.userId, companyId: companies.id, companyName: companies.name, isApprover: companyMembers.isApprover })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(and(inArray(companyMembers.userId, ids), isNull(companies.deletedAt))),
  ]);
  return rows.map((u) => ({
    ...toMemberDTO(u),
    roles: roleRows.filter((r) => r.userId === u.id && r.companyId === null).map((r) => ({ id: r.roleId, name: r.roleName, key: r.roleKey })),
    companies: companyRows
      .filter((c) => c.userId === u.id && canAccessCompany(access, c.companyId))
      .map((c) => ({
        id: c.companyId,
        name: c.companyName,
        isApprover: c.isApprover,
        roles: roleRows.filter((r) => r.userId === u.id && r.companyId === c.companyId).map((r) => ({ id: r.roleId, name: r.roleName })),
      })),
  }));
}

export async function getMember(ctx: AuthContext, id: string) {
  const list = await listMembers(ctx, {});
  const m = list.find((x) => x.id === id);
  if (!m) throw notFound("Member");
  return m;
}

function inviteUrl(token: string) {
  return `${new URL(env().APP_URL).origin}/accept-invite?token=${encodeURIComponent(token)}`;
}

async function issueInvitation(ctx: AuthContext, userId: string) {
  const db = await getDb();
  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86400_000);
  // Invalidate previous pending invitations for this user.
  await db.delete(invitations).where(and(eq(invitations.userId, userId), isNull(invitations.acceptedAt)));
  await db.insert(invitations).values({ organizationId: ctx.organizationId, userId, tokenHash: hashToken(token), expiresAt, invitedBy: ctx.userId });
  const url = inviteUrl(token);
  // Email the link when an email driver is configured (the link is encrypted inside the queued job).
  const [u] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId));
  const job = u ? await queueEmail(ctx.organizationId, { to: u.email, ...(await invitationEmail(ctx, userId, u, url, expiresAt)) }) : null;
  return { inviteUrl: url, expiresAt, emailQueued: Boolean(job), emailEnabled: await emailAvailable(ctx.organizationId), emailTo: u?.email ?? null };
}

/** The invitation email: who invited them, the access they'll get, and the one-time link. */
async function invitationEmail(ctx: AuthContext, userId: string, u: { email: string; name: string }, url: string, expiresAt: Date) {
  const db = await getDb();
  const [roleRows, companyRows] = await Promise.all([
    db
      .select({ name: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, userId), isNull(userRoles.companyId))),
    db
      .select({ name: companies.name })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(and(eq(companyMembers.userId, userId), eq(companyMembers.organizationId, ctx.organizationId), isNull(companies.deletedAt))),
  ]);
  const expiry = expiresAt.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
  const body = [
    `Hi ${u.name},`,
    "",
    `${ctx.name} has invited you to join ${APP_NAME_TOKEN}.`,
    roleRows.length ? `Your role: ${roleRows.map((r) => r.name).join(", ")}` : "",
    companyRows.length ? `Companies: ${companyRows.map((c) => c.name).sort().join(", ")}` : "",
    `Sign-in email: ${u.email}`,
    "",
    `Click the button below to choose your password and activate your account. The link works once and expires on ${expiry} (${INVITE_TTL_DAYS} days).`,
  ]
    .filter((l, i, all) => l !== "" || (all[i - 1] ?? "") !== "")
    .join("\n");
  return renderEmail({
    title: `${ctx.name} invited you to ${APP_NAME_TOKEN}`,
    body,
    link: url,
    linkLabel: "Accept invitation",
    footer: "If you weren't expecting this invitation, you can ignore this email — no account is activated until the link is used.",
  });
}

/**
 * Creates an invited member. The one-time link is emailed when an email driver is configured and is also
 * returned to the inviting administrator (to share manually otherwise). It is never stored in plaintext.
 */
export async function inviteMember(ctx: AuthContext, input: unknown) {
  const actor = await authorize(ctx, "members.manage");
  const data = inviteMemberSchema.parse(input);
  const db = await getDb();
  const roleDefs = await loadRoles(db, ctx.organizationId, data.roleIds);
  assertCanGrant(actor, roleDefs);
  const companyIds = data.companies.map((c) => c.companyId);
  if (companyIds.length) {
    const valid = await db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.organizationId, ctx.organizationId), inArray(companies.id, companyIds), isNull(companies.deletedAt)));
    if (valid.length !== new Set(companyIds).size) throw badRequest("One or more companies are invalid");
    if (!actor.accessAll && companyIds.some((id) => !actor.memberCompanyIds.has(id))) throw forbidden();
  }
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, data.email));
  if (existing) throw conflict("A user with this email already exists");

  const user = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({ organizationId: ctx.organizationId, email: data.email, name: data.name, status: "invited" })
      .returning();
    await tx.insert(userRoles).values(data.roleIds.map((roleId) => ({ userId: u!.id, roleId })));
    if (data.companies.length) {
      await tx.insert(companyMembers).values(
        data.companies.map((c) => ({
          organizationId: ctx.organizationId,
          companyId: c.companyId,
          userId: u!.id,
          isApprover: c.isApprover,
          assignedBy: ctx.userId,
        })),
      );
    }
    await recordAudit(
      ctx,
      {
        action: "member.invite",
        entityType: "user",
        entityId: u!.id,
        newValue: { email: data.email, name: data.name, roles: roleDefs.map((r) => r.name), companies: companyIds },
      },
      tx,
    );
    return u!;
  });
  const invite = await issueInvitation(ctx, user.id);
  return { member: toMemberDTO(user), ...invite };
}

export async function resendInvitation(ctx: AuthContext, id: string) {
  await authorize(ctx, "members.manage");
  const u = await loadMemberOrThrow(ctx, id);
  if (u.status !== "invited") throw badRequest("This member has already accepted their invitation");
  const invite = await issueInvitation(ctx, u.id);
  await recordAudit(ctx, { action: "member.invite_resend", entityType: "user", entityId: u.id });
  return invite;
}

export async function updateMember(ctx: AuthContext, id: string, input: unknown) {
  const actor = await authorize(ctx, "members.manage");
  const data = updateMemberSchema.parse(input);
  const target = await loadMemberOrThrow(ctx, id);
  const db = await getDb();

  const currentRoles = await db
    .select({ id: roles.id, key: roles.key, name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, id), isNull(userRoles.companyId)));

  // Actors can't modify someone holding permissions beyond their own (e.g. an Admin editing a Super Admin).
  const currentDefs = await loadRoles(db, ctx.organizationId, currentRoles.map((r) => r.id));
  assertCanGrant(actor, currentDefs);

  const wasSuperAdmin = currentRoles.some((r) => r.key === "super_admin");
  let newDefs = currentDefs;
  if (data.roleIds) {
    newDefs = await loadRoles(db, ctx.organizationId, data.roleIds);
    assertCanGrant(actor, newDefs);
  }
  const willBeSuperAdmin = newDefs.some((r) => r.key === "super_admin");
  const deactivating = data.status === "deactivated" && target.status !== "deactivated";

  if (wasSuperAdmin && (!willBeSuperAdmin || deactivating) && (await otherActiveSuperAdmins(db, ctx.organizationId, id)) === 0) {
    throw conflict("The organization must keep at least one active Super Administrator");
  }
  if (id === ctx.userId && deactivating) throw badRequest("You cannot deactivate your own account");
  const emailChanging = data.email !== undefined && data.email !== target.email;
  if (emailChanging) {
    // Your own email needs password re-authentication: Account security.
    if (id === ctx.userId) throw badRequest("Change your own sign-in email under Account security.");
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, data.email!));
    if (taken && taken.id !== id) throw new AppError("conflict", "That email address is already used by another account.", { fieldErrors: { email: ["Already in use"] } });
  }

  let nextStatus = target.status;
  if (data.status === "deactivated") nextStatus = "deactivated";
  if (data.status === "active" && target.status === "deactivated") nextStatus = target.passwordHash ? "active" : "invited";
  const approving = data.status === "active" && target.status === "pending";
  if (approving) {
    if (newDefs.length === 0) throw badRequest("Give the member at least one role before approving");
    nextStatus = "active";
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(users)
      .set({ ...(data.name ? { name: data.name } : {}), ...(emailChanging ? { email: data.email! } : {}), status: nextStatus })
      .where(eq(users.id, id))
      .returning();
    if (emailChanging) await tx.delete(emailChangeTokens).where(eq(emailChangeTokens.userId, id));
    if (data.roleIds) {
      await tx.delete(userRoles).where(and(eq(userRoles.userId, id), isNull(userRoles.companyId)));
      await tx.insert(userRoles).values(data.roleIds.map((roleId) => ({ userId: id, roleId })));
    }
    const prev: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    if (data.name && data.name !== target.name) {
      prev.name = target.name;
      next.name = data.name;
    }
    if (nextStatus !== target.status) {
      prev.status = target.status;
      next.status = nextStatus;
    }
    if (emailChanging) {
      prev.email = target.email;
      next.email = data.email;
    }
    if (data.roleIds) {
      prev.roles = currentDefs.map((r) => r.name);
      next.roles = newDefs.map((r) => r.name);
    }
    await recordAudit(
      ctx,
      {
        action: approving ? "member.approve" : deactivating && target.status === "pending" ? "member.reject" : deactivating ? "member.deactivate" : data.status === "active" ? "member.reactivate" : "member.update",
        entityType: "user",
        entityId: id,
        previousValue: prev,
        newValue: next,
      },
      tx,
    );
    return u!;
  });
  if (deactivating) await revokeUserSessions(id);
  if (emailChanging) {
    await notify({ organizationId: ctx.organizationId, userId: id, type: "account.email_changed", title: `${ctx.name} changed your sign-in email to ${data.email}`, link: "/account/security" });
    // Tell the previous address too, so an unexpected change is noticed.
    await queueEmail(ctx.organizationId, {
      to: target.email,
      ...renderEmail({
        title: `Your ${APP_NAME_TOKEN} sign-in email was changed`,
        body: `${ctx.name} changed the sign-in email for your account from ${target.email} to ${data.email}. If this is unexpected, contact your administrator.`,
        footer: "Sent for your account's security.",
      }),
    });
  }
  if (approving) {
    await notify({
      organizationId: ctx.organizationId,
      userId: id,
      type: "member.approved",
      title: "Your account was approved",
      body: `You can now sign in. Roles: ${newDefs.map((r) => r.name).join(", ")}`,
      link: "/dashboard",
      email: true,
    });
  } else if (data.roleIds && id !== ctx.userId) {
    await notify({ organizationId: ctx.organizationId, userId: id, type: "member.roles_changed", title: "Your roles were updated", body: `Roles: ${newDefs.map((r) => r.name).join(", ")}`, link: "/team" });
  }
  return toMemberDTO(updated);
}

/** Assign (or update) a member's access to a company, with optional company-scoped roles. */
export async function assignCompany(ctx: AuthContext, input: unknown) {
  const actor = await authorize(ctx, "members.manage");
  const data = assignCompanySchema.parse(input);
  const db = await getDb();
  const target = await loadMemberOrThrow(ctx, data.userId);
  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, data.companyId), eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)));
  if (!company || !canAccessCompany(actor, company.id)) throw notFound("Company");
  const roleDefs = await loadRoles(db, ctx.organizationId, data.roleIds);
  assertCanGrant(actor, roleDefs);

  const isNew = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(and(eq(companyMembers.companyId, company.id), eq(companyMembers.userId, target.id)));
    if (existing) {
      await tx.update(companyMembers).set({ isApprover: data.isApprover }).where(eq(companyMembers.id, existing.id));
    } else {
      await tx.insert(companyMembers).values({
        organizationId: ctx.organizationId,
        companyId: company.id,
        userId: target.id,
        isApprover: data.isApprover,
        assignedBy: ctx.userId,
      });
    }
    await tx.delete(userRoles).where(and(eq(userRoles.userId, target.id), eq(userRoles.companyId, company.id)));
    if (data.roleIds.length) {
      await tx.insert(userRoles).values(data.roleIds.map((roleId) => ({ userId: target.id, roleId, companyId: company.id })));
    }
    await recordAudit(
      ctx,
      {
        action: existing ? "member.company_update" : "member.company_assign",
        entityType: "user",
        entityId: target.id,
        companyId: company.id,
        newValue: { company: company.name, isApprover: data.isApprover, companyRoles: roleDefs.map((r) => r.name) },
      },
      tx,
    );
    return !existing;
  });
  if (isNew && target.id !== ctx.userId) {
    await notify({
      organizationId: ctx.organizationId,
      userId: target.id,
      companyId: company.id,
      type: "member.company_assigned",
      title: `You were assigned to ${company.name}`,
      body: `${ctx.name} gave you access to ${company.name}.${data.isApprover ? " You are an approver for this company." : ""}`,
      link: `/companies/${company.id}`,
      // Active members also get an email (respecting their notification preference). Invited members get
      // the access summary in their invitation email instead.
      email: true,
    });
  }
  return { ok: true, created: isNew };
}

export async function unassignCompany(ctx: AuthContext, input: unknown) {
  const actor = await authorize(ctx, "members.manage");
  const data = unassignCompanySchema.parse(input);
  await loadMemberOrThrow(ctx, data.userId);
  if (!canAccessCompany(actor, data.companyId)) throw notFound("Company");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, data.companyId),
          eq(companyMembers.userId, data.userId),
          eq(companyMembers.organizationId, ctx.organizationId),
        ),
      )
      .returning({ id: companyMembers.id });
    if (removed.length === 0) throw notFound("Assignment");
    await tx.delete(userRoles).where(and(eq(userRoles.userId, data.userId), eq(userRoles.companyId, data.companyId)));
    await recordAudit(ctx, { action: "member.company_unassign", entityType: "user", entityId: data.userId, companyId: data.companyId }, tx);
  });
}

/** Members of the org who could be assigned to a company (for pickers). */
export async function listAssignableMembers(ctx: AuthContext) {
  await authorize(ctx, "members.manage");
  const db = await getDb();
  return db
    .select({ id: users.id, name: users.name, email: users.email, status: users.status })
    .from(users)
    .where(and(eq(users.organizationId, ctx.organizationId), isNull(users.deletedAt), or(eq(users.status, "active"), eq(users.status, "invited"))!))
    .orderBy(asc(users.name));
}

/** Current user's own profile + effective access summary (for the UI shell). */
export async function getMe(ctx: AuthContext) {
  const access = await getAccess(ctx);
  const db = await getDb();
  const roleRows = await db
    .select({ name: roles.name, key: roles.key })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.companyId)));
  return {
    id: ctx.userId,
    name: ctx.name,
    email: ctx.email,
    organizationId: ctx.organizationId,
    roles: roleRows,
    permissions: [...access.orgPermissions],
    companyPermissions: Object.fromEntries([...access.companyPermissions].map(([k, v]) => [k, [...v]])),
    accessAll: access.accessAll,
  };
}

/** In-app (+ email) notification to every active member who can manage members. */
export async function notifyMemberManagers(
  organizationId: string,
  n: { type: string; title: string; body?: string; link?: string },
) {
  const db = await getDb();
  const candidates = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.organizationId, organizationId), eq(users.status, "active"), isNull(users.deletedAt)));
  const managers: string[] = [];
  for (const c of candidates) if (can(await loadAccessProfile(db, c.id), "members.manage")) managers.push(c.id);
  await notify(managers.slice(0, 50).map((userId) => ({ organizationId, userId, ...n, email: true })));
}
