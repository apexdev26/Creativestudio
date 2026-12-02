import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireContext } from "./session";
import { can, canAnywhere, getAccess } from "@/server/modules/rbac/access";
import { listCompanyOptions } from "@/server/modules/companies/service";
import type { PermissionKey } from "@/server/modules/rbac/permissions";
import { SELECTED_COMPANY_COOKIE } from "@/lib/constants";
import { AppError } from "@/server/http/errors";

/** Per-request page context: identity, access profile, visible companies and the selected company. */
export const getPageContext = cache(async () => {
  const ctx = await requireContext();
  const [access, companyOptions, store] = await Promise.all([getAccess(ctx), listCompanyOptions(ctx), cookies()]);
  const raw = store.get(SELECTED_COMPANY_COOKIE)?.value;
  const selectedCompanyId = raw && companyOptions.some((c) => c.id === raw) ? raw : null;
  return {
    ctx,
    access,
    companyOptions,
    selectedCompanyId,
    can: (p: PermissionKey, companyId?: string) => can(access, p, companyId),
    canAnywhere: (p: PermissionKey) => canAnywhere(access, p),
  };
});

/** For pages: render 404 for out-of-scope resources and redirect to dashboard on missing permission. */
export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    if (e instanceof AppError && e.code === "forbidden") redirect("/dashboard?denied=1");
    throw e;
  }
}
