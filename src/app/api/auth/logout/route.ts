import { NextResponse } from "next/server";
import { publicRoute } from "@/server/http/route";
import { logout } from "@/server/modules/auth/service";
import { SESSION_COOKIE } from "@/server/auth/session";
import { recordAudit } from "@/server/modules/audit/service";

export const POST = publicRoute(async (req, { ctx }) => {
  await logout(req.cookies.get(SESSION_COOKIE)?.value);
  if (ctx) await recordAudit(ctx, { action: "auth.logout", entityType: "user", entityId: ctx.userId });
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
});
