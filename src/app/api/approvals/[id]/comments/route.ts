import { NextResponse } from "next/server";
import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { addComment, getApprovalState } from "@/server/modules/approvals/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => (await getApprovalState(ctx, uuidParam.parse(params.id))).comments);
/** { body, versionNo?, parentId?, annotation?: { mediaId, x, y, w, h } (fractions 0–1) } */
export const POST = apiRoute<P>(async (req, { ctx, params }) => NextResponse.json(await addComment(ctx, uuidParam.parse(params.id), await readJson(req)), { status: 201 }));