import { z } from "zod";

export const inviteMemberSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  /** Org-wide roles. */
  roleIds: z.array(z.uuid()).min(1, "Select at least one role").max(10),
  companies: z
    .array(z.object({ companyId: z.uuid(), isApprover: z.boolean().optional().default(false) }))
    .max(200)
    .optional()
    .default([]),
});

export const updateMemberSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  /** Admin correction of a member's sign-in email (not for your own account — use Account security). */
  email: z.string().trim().pipe(z.email().max(254)).transform((e) => e.toLowerCase()).optional(),
  roleIds: z.array(z.uuid()).min(1, "A member needs at least one role").max(10).optional(),
  status: z.enum(["active", "deactivated"]).optional(),
});

export const assignCompanySchema = z.object({
  userId: z.uuid(),
  companyId: z.uuid(),
  isApprover: z.boolean().optional().default(false),
  /** Extra roles that apply only within this company. */
  roleIds: z.array(z.uuid()).max(10).optional().default([]),
});

export const unassignCompanySchema = z.object({ userId: z.uuid(), companyId: z.uuid() });

export const memberListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["active", "invited", "pending", "deactivated", "all"]).optional().default("all"),
  companyId: z.uuid().optional(),
});

export const roleInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().nullable(),
  permissions: z.array(z.string().max(60)).max(100),
});
