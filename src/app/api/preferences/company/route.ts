import { NextResponse } from "next/server";
import { z } from "zod";
import { apiRoute, parseJson } from "@/server/http/route";
import { authorizeCompany } from "@/server/modules/rbac/access";
import { SELECTED_COMPANY_COOKIE } from "@/lib/constants";

/** Persist the top-bar company selector. Access is validated here and again on every read. */
export const POST = apiRoute(async (req, { ctx }) => {
  const { companyId } = await parseJson(req, z.object({ companyId: z.uuid().nullable() }));
  if (companyId) await authorizeCompany(ctx, "companies.view", companyId);
  const res = NextResponse.json({ companyId });
  if (companyId) {
    res.cookies.set(SELECTED_COMPANY_COOKIE, companyId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 180 });
  } else res.cookies.delete(SELECTED_COMPANY_COOKIE);
  return res;
});
