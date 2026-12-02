import { NextResponse, type NextRequest } from "next/server";
import { apiRoute } from "@/server/http/route";
import { AppError } from "@/server/http/errors";
import { handleOAuthCallback } from "@/server/modules/meta/connections";
import { discoverAssets } from "@/server/modules/meta/assets";
import { env } from "@/server/config/env";

/**
 * Facebook redirects here after consent. Errors are surfaced on the Meta Integrations page
 * (message only - never tokens or codes in the URL).
 */
export const GET = apiRoute(async (req: NextRequest, { ctx }) => {
  const base = new URL("/meta-integrations", env().APP_URL);
  try {
    const conn = await handleOAuthCallback(ctx, Object.fromEntries(req.nextUrl.searchParams.entries()));
    base.searchParams.set("connected", "1");
    try {
      await discoverAssets(ctx, conn.id);
    } catch (e) {
      base.searchParams.set("warning", e instanceof Error ? e.message.slice(0, 300) : "Asset discovery failed");
    }
  } catch (e) {
    base.searchParams.set("error", e instanceof AppError ? e.message.slice(0, 300) : "Meta authorization failed");
    if (!(e instanceof AppError)) console.error("[meta oauth] callback failed", e);
  }
  return NextResponse.redirect(base, 302);
});