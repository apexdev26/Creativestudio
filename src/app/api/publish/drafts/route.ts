import { NextResponse } from "next/server";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { createDraft, draftListQuery, listDrafts } from "@/server/modules/publishing/service";

export const GET = apiRoute(async (req, { ctx }) => listDrafts(ctx, parseQuery(req, draftListQuery)));
/** { creativeId } — creative must be approved at its current version. */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await createDraft(ctx, await readJson(req)), { status: 201 }));