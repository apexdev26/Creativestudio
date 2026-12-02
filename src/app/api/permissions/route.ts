import { apiRoute } from "@/server/http/route";
import { ALL_PERMISSIONS, ORG_LEVEL_PERMISSIONS, PERMISSIONS } from "@/server/modules/rbac/permissions";

export const GET = apiRoute(async () =>
  ALL_PERMISSIONS.map((key) => ({ key, ...PERMISSIONS[key], orgLevelOnly: ORG_LEVEL_PERMISSIONS.includes(key) })),
);
