import type { AccessProfile } from "@/server/modules/rbac/access";

/** Identity + request metadata passed to every domain service call. */
export interface AuthContext {
  userId: string;
  organizationId: string;
  email: string;
  name: string;
  sessionId?: string;
  /** Session's second-factor state; API routes and pages only accept "none"/"verified" by default. */
  mfaState?: "none" | "verified" | "pending" | "enroll_required";
  ip?: string | null;
  userAgent?: string | null;
  /** Lazily loaded, cached for the lifetime of the request. */
  access?: AccessProfile;
}
