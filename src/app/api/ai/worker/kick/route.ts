import { apiRoute } from "@/server/http/route";
import { resolveWorkerMode } from "@/server/modules/ai/worker-mode";

/**
 * POST /api/ai/worker/kick — sent by pages that show running background work while they poll.
 * In serverless mode the route wrapper drains one queued job in the background of this request
 * (see kickServerlessWorker); in other modes it does nothing. Never exposes job data.
 */
export const POST = apiRoute(async () => ({ mode: resolveWorkerMode() }));
