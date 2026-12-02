"use client";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
  /** Field errors from a zod flattenError() payload. */
  get fieldErrors(): Record<string, string> {
    const d = this.details as { fieldErrors?: Record<string, string[]> } | undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(d?.fieldErrors ?? {})) if (v?.[0]) out[k] = v[0];
    return out;
  }
}

/** Same-origin JSON fetch. Cookies are sent automatically; the browser sets Origin for CSRF checks. */
export async function api<T = unknown>(path: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { ...(isForm || init.body === undefined ? {} : { "Content-Type": "application/json" }), ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error ?? {};
    if (typeof window !== "undefined" && !path.startsWith("/api/auth/") && !path.startsWith("/api/me/mfa/") && !path.startsWith("/api/me/security")) {
      const next = encodeURIComponent(window.location.pathname);
      if (e.code === "mfa_required") window.location.href = `/login/mfa?next=${next}`;
      else if (e.code === "mfa_enrollment_required") window.location.href = `/mfa-setup?next=${next}`;
      else if (res.status === 401) window.location.href = `/login?next=${next}`;
    }
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.details);
  }
  return data as T;
}
