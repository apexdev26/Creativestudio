import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { listAuditLogs } from "@/server/modules/audit/service";

const query = z.object({
  companyId: z.union([z.uuid(), z.literal("none")]).optional(),
  userId: z.uuid().optional(),
  entityType: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  status: z.enum(["success", "failure"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = apiRoute(async (req, { ctx }) => listAuditLogs(ctx, parseQuery(req, query)));
