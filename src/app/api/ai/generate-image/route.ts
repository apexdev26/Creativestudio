import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { enqueueJob } from "@/server/modules/ai/jobs";

/** Enqueues a background image job: { companyId, prompt, size?, count?, providerKey?, model? } -> 202 { job }. */
export const POST = apiRoute(async (req, { ctx }) => {
  const input = await readJson(req);
  const job = await enqueueJob(ctx, { jobType: "ai.image", input, idempotencyKey: req.headers.get("idempotency-key") ?? undefined });
  return NextResponse.json(job, { status: 202 });
});