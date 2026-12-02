import { NextResponse } from "next/server";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { enqueueJob, jobListQuery, listJobs } from "@/server/modules/ai/jobs";

export const GET = apiRoute(async (req, { ctx }) => listJobs(ctx, parseQuery(req, jobListQuery)));

/** { jobType: "ai.ad_copy" | "ai.image", input, idempotencyKey? } -> 202 */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await enqueueJob(ctx, await readJson(req)), { status: 202 }));