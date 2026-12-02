import { NextResponse } from "next/server";
import { apiRoute } from "@/server/http/route";
import { startOAuth } from "@/server/modules/meta/connections";

/** Redirects the browser to Facebook Login with a single-use, user-bound state. */
export const GET = apiRoute(async (_req, { ctx }) => {
  const { url } = await startOAuth(ctx);
  return NextResponse.redirect(url, 302);
});