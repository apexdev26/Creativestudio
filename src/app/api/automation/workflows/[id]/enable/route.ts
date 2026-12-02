import { z } from "zod";
import { apiRoute, parseJson, uuidParam } from "@/server/http/route";
import { setWorkflowEnabled } from "@/server/modules/automation/service";

type P = { id: string };
export const POST = apiRoute<P>(async (req, { ctx, params }) => setWorkflowEnabled(ctx, uuidParam.parse(params.id), (await parseJson(req, z.object({ enabled: z.boolean() }))).enabled));