import { NextResponse } from "next/server";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { inviteMember, listMembers } from "@/server/modules/members/service";
import { memberListQuerySchema } from "@/lib/validation/member";

export const GET = apiRoute(async (req, { ctx }) => listMembers(ctx, parseQuery(req, memberListQuerySchema)));

/** Invite a member. Response includes the one-time `inviteUrl` and `emailQueued` (true when an email driver is configured). */
export const POST = apiRoute(async (req, { ctx }) =>
  NextResponse.json(await inviteMember(ctx, await readJson(req)), { status: 201 }),
);
