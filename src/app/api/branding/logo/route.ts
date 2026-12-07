import { NextResponse } from "next/server";
import { getInstallationLogo } from "@/server/modules/branding/service";
import { DEFAULT_LOGO_URL } from "@/lib/branding";

export const dynamic = "force-dynamic";

/**
 * Public logo (sign-in page, browser icon). Serves the custom logo uploaded by the Super Administrator,
 * or redirects to the default. Always a re-encoded PNG; never user-controlled content types.
 */
export async function GET(req: Request) {
  const data = await getInstallationLogo().catch(() => null);
  if (!data) return NextResponse.redirect(new URL(DEFAULT_LOGO_URL, req.url), 302);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
}