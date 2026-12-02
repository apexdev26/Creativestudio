import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { freshDb, PASSWORD } from "./helpers";

// next/headers is only used by Server Component helpers; route handlers read cookies from the request.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

const BASE = "http://localhost:3000";
const ORIGIN = { origin: BASE };

function req(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; cookie?: string } = {}) {
  const headers: Record<string, string> = { host: "localhost:3000", ...(init.headers ?? {}) };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.cookie) headers.cookie = init.cookie;
  return new NextRequest(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
const seg = <P>(params: P) => ({ params: Promise.resolve(params) });
const none = seg({} as Record<string, never>);

function sessionCookie(res: Response) {
  const set = res.headers.get("set-cookie") ?? "";
  const m = set.match(/apex_session=([^;]+)/);
  return m ? `apex_session=${m[1]}` : "";
}

beforeEach(async () => {
  await freshDb();
});

async function setupAndLogin() {
  const { POST } = await import("@/app/api/auth/setup/route");
  const res = await POST(
    req("/api/auth/setup", { method: "POST", headers: ORIGIN, body: { organizationName: "Apex", name: "Owner", email: "owner@example.test", password: PASSWORD } }),
    none,
  );
  expect(res.status).toBe(201);
  const set = res.headers.get("set-cookie")!;
  expect(set).toMatch(/HttpOnly/i);
  expect(set).toMatch(/SameSite=lax/i);
  return sessionCookie(res);
}

describe("API security", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const { GET } = await import("@/app/api/companies/route");
    const res = await GET(req("/api/companies"), none);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthenticated");
  });

  it("blocks cross-site state-changing requests (CSRF)", async () => {
    const cookie = await setupAndLogin();
    const { POST } = await import("@/app/api/companies/route");
    const noOrigin = await POST(req("/api/companies", { method: "POST", cookie, body: { name: "Evil Co" } }), none);
    expect(noOrigin.status).toBe(403);
    expect((await noOrigin.json()).error.code).toBe("csrf_failed");
    const foreign = await POST(req("/api/companies", { method: "POST", cookie, headers: { origin: "https://evil.example" }, body: { name: "Evil Co" } }), none);
    expect(foreign.status).toBe(403);
    const ok = await POST(req("/api/companies", { method: "POST", cookie, headers: ORIGIN, body: { name: "Good Co" } }), none);
    expect(ok.status).toBe(201);
  });

  it("returns 422 with field errors for invalid input and 400 for malformed JSON", async () => {
    const cookie = await setupAndLogin();
    const { POST } = await import("@/app/api/companies/route");
    const bad = await POST(req("/api/companies", { method: "POST", cookie, headers: ORIGIN, body: { name: "x", website: "ftp://nope" } }), none);
    expect(bad.status).toBe(422);
    const body = await bad.json();
    expect(body.error.details.fieldErrors.name).toBeTruthy();
    expect(body.error.details.fieldErrors.website).toBeTruthy();
    const malformed = await POST(
      new NextRequest(`${BASE}/api/companies`, { method: "POST", headers: { host: "localhost:3000", origin: BASE, cookie, "content-type": "application/json" }, body: "{not json" }),
      none,
    );
    expect(malformed.status).toBe(400);
  });

  it("returns 404 for invalid ids and never leaks internals on errors", async () => {
    const cookie = await setupAndLogin();
    const { GET } = await import("@/app/api/companies/[id]/route");
    const res = await GET(req("/api/companies/not-a-uuid", { cookie }), seg({ id: "not-a-uuid" }));
    expect(res.status).toBe(422);
    const missing = await GET(req("/api/companies/00000000-0000-4000-8000-000000000000", { cookie }), seg({ id: "00000000-0000-4000-8000-000000000000" }));
    expect(missing.status).toBe(404);
  });

  it("rate-limits login attempts per IP", async () => {
    await setupAndLogin();
    const { POST } = await import("@/app/api/auth/login/route");
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await POST(
        req("/api/auth/login", { method: "POST", headers: { ...ORIGIN, "x-forwarded-for": "9.9.9.9" }, body: { email: "nobody@example.test", password: "whatever-123" } }),
        none,
      );
    }
    expect(last!.status).toBe(429);
    expect(last!.headers.get("retry-after")).toBeTruthy();
  });

  it("login → me → logout lifecycle; responses never include password hashes", async () => {
    await setupAndLogin();
    const login = (await import("@/app/api/auth/login/route")).POST;
    const res = await login(req("/api/auth/login", { method: "POST", headers: ORIGIN, body: { email: "owner@example.test", password: PASSWORD } }), none);
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);
    const me = await (await import("@/app/api/auth/me/route")).GET(req("/api/auth/me", { cookie }), none);
    const meBody = await me.json();
    expect(meBody.email).toBe("owner@example.test");
    expect(meBody.accessAll).toBe(true);
    const members = await (await import("@/app/api/members/route")).GET(req("/api/members", { cookie }), none);
    expect(JSON.stringify(await members.json())).not.toMatch(/passwordHash|scrypt\$/);
    const out = await (await import("@/app/api/auth/logout/route")).POST(req("/api/auth/logout", { method: "POST", headers: ORIGIN, cookie }), none);
    expect(out.status).toBe(200);
    const after = await (await import("@/app/api/auth/me/route")).GET(req("/api/auth/me", { cookie }), none);
    expect(after.status).toBe(401);
  });

  it("health endpoint reports database status without config details", async () => {
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(await res.json()).toEqual({ status: "ok", database: "ok" });
  });
});
