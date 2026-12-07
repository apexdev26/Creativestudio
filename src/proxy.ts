import { NextResponse, type NextRequest } from "next/server";

/**
 * 1. Per-request nonce-based Content-Security-Policy for pages: inline scripts run only with the nonce
 *    (Next.js applies it to its own scripts automatically; the theme bootstrap reads it via headers()).
 *    'strict-dynamic' lets those trusted scripts load their chunks. No 'unsafe-inline' for scripts.
 * 2. Optimistic route guard: bounce visitors without a session cookie to /login before rendering.
 *    This is a UX optimisation only — the session is fully validated server-side in the app layout
 *    and in every API route.
 */
const PUBLIC_PATHS = ["/login", "/signup", "/setup", "/accept-invite", "/forgot-password", "/reset-password", "/confirm-email"];
const isProd = process.env.NODE_ENV === "production";
const COOKIE = isProd ? "__Host-apex_session" : "apex_session";

export function buildPageCsp(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isProd ? "" : " 'unsafe-eval'"}`,
    // Inline style attributes (Radix positioning, charts) still need 'unsafe-inline' for styles only.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self' https://www.facebook.com", // Meta ad previews
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(isProd ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const nonce = btoa(crypto.randomUUID());
  const csp = buildPageCsp(nonce);

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!isPublic && !req.cookies.get(COOKIE)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
    return NextResponse.redirect(url);
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  // Pages only: API routes (JSON, own CSP), Next internals, static files and link prefetches are skipped.
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|webp|ico|txt)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
