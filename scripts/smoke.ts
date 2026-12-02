/**
 * Post-deploy smoke test (read-only, no credentials, no data changes):
 *   npm run smoke -- https://staging.example.com
 * Checks health/readiness, security headers, nonce CSP, auth gates and CSRF rejection.
 */
const base = (process.argv[2] ?? process.env.SMOKE_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failed = 0;

function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}

async function main() {
  const health = await fetch(`${base}/api/health`);
  check("GET /api/health → 200", health.status === 200, String(health.status));

  const ready = await fetch(`${base}/api/health/ready`);
  const readyBody = (await ready.json().catch(() => ({}))) as { status?: string; checks?: Record<string, string> };
  check("GET /api/health/ready → database ok", readyBody.checks?.database === "ok", JSON.stringify(readyBody.checks ?? {}));
  if (readyBody.checks?.rls !== "ok") console.log(`  ! RLS check: ${readyBody.checks?.rls ?? "unknown"} (app role must not be superuser/BYPASSRLS)`);
  if (readyBody.checks?.worker && readyBody.checks.worker !== "ok") console.log("  ! worker heartbeat is stale — is `npm run worker` running?");

  const login = await fetch(`${base}/login`, { redirect: "manual" });
  check("GET /login → 200", login.status === 200, String(login.status));
  const csp = login.headers.get("content-security-policy") ?? "";
  const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
  check("page CSP uses a nonce", /'nonce-[A-Za-z0-9+/=]+'/.test(scriptSrc), scriptSrc.trim());
  check("page CSP has no 'unsafe-inline' scripts", !scriptSrc.includes("'unsafe-inline'"));
  check("frame-ancestors 'none'", csp.includes("frame-ancestors 'none'"));
  for (const h of ["x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy"]) check(`header ${h}`, login.headers.has(h), login.headers.get(h) ?? "missing");
  if (base.startsWith("https://")) check("HSTS", (login.headers.get("strict-transport-security") ?? "").includes("max-age="));
  check("no X-Powered-By", !login.headers.has("x-powered-by"));

  const me = await fetch(`${base}/api/auth/me`);
  check("GET /api/auth/me without session → 401", me.status === 401, String(me.status));
  check("API responses carry X-Request-Id", me.headers.has("x-request-id"));

  const csrf = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" });
  check("cross-site POST → 403 csrf_failed", csrf.status === 403, String(csrf.status));

  const dash = await fetch(`${base}/dashboard`, { redirect: "manual" });
  check("GET /dashboard without session → redirect to /login", dash.status >= 300 && dash.status < 400 && (dash.headers.get("location") ?? "").includes("/login"), `${dash.status} ${dash.headers.get("location") ?? ""}`);

  console.log(failed ? `\n${failed} check(s) failed` : "\nAll smoke checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("✖ smoke test error:", e instanceof Error ? e.message : e);
  process.exit(1);
});
