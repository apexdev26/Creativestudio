import "server-only";
import { createHmac } from "node:crypto";
import { env } from "@/server/config/env";

/**
 * Thin, typed wrapper over the Graph / Marketing API.
 * - Versioned base URL (META_GRAPH_API_VERSION).
 * - Token sent in the Authorization header (never in URLs → not in proxy/access logs).
 * - appsecret_proof on every call when the app secret is configured.
 * - Parses Meta error envelopes into MetaApiError with classification helpers.
 * - Retries idempotent GETs on throttling / 5xx with backoff. POSTs are never retried
 *   automatically (a retry could create duplicate campaigns/ads).
 * - Records rate-limit usage headers for observability.
 */

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike | undefined;

/** Test hook: route all Graph API traffic to a fake. */
export function setMetaFetch(f: FetchLike | undefined) {
  fetchImpl = f;
}

export const GRAPH_HOST = "https://graph.facebook.com";

export class MetaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly type?: string,
    readonly fbtraceId?: string,
    readonly userTitle?: string,
    readonly userMessage?: string,
  ) {
    super(message);
    this.name = "MetaApiError";
  }
  /** Expired / invalidated / revoked token → user must reauthorize. */
  get isTokenError() {
    return this.code === 190 || this.code === 102 || this.code === 463 || this.code === 467;
  }
  /** Application, user or ad-account level throttling. */
  get isRateLimit() {
    return [4, 17, 32, 613, 80000, 80003, 80004, 80014].includes(this.code ?? -1);
  }
  /** Missing permission / app review / not authorised on asset. */
  get isPermissionError() {
    return this.code === 10 || (this.code !== undefined && this.code >= 200 && this.code < 300);
  }
}

export type GraphParams = Record<string, string | number | boolean | object | undefined | null>;

export interface UsageSnapshot {
  app?: unknown;
  businessUseCase?: unknown;
  adAccount?: unknown;
  at: Date;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function encodeParams(params: GraphParams): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    sp.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  return sp;
}

export class MetaClient {
  lastUsage?: UsageSnapshot;
  private readonly version: string;

  constructor(
    private readonly accessToken: string,
    opts: { version?: string; appSecret?: string | null } = {},
  ) {
    this.version = opts.version ?? env().META_GRAPH_API_VERSION;
    this.appSecret = opts.appSecret === undefined ? (env().META_APP_SECRET ?? null) : opts.appSecret;
  }
  private readonly appSecret: string | null;

  private url(path: string) {
    const clean = path.replace(/^\/+/, "");
    if (!/^[A-Za-z0-9_./-]+$/.test(clean)) throw new Error(`Invalid Graph path: ${path}`);
    return `${GRAPH_HOST}/${this.version}/${clean}`;
  }

  private proof(): Record<string, string> {
    if (!this.appSecret || !this.accessToken) return {};
    return { appsecret_proof: createHmac("sha256", this.appSecret).update(this.accessToken).digest("hex") };
  }

  private async request<T>(method: "GET" | "POST" | "DELETE", path: string, params: GraphParams = {}, attempt = 0): Promise<T> {
    const doFetch = fetchImpl ?? fetch;
    const all = encodeParams({ ...params, ...this.proof() });
    // Empty token = client-credential endpoints (oauth/access_token, debug_token) authenticated by params.
    const headers: Record<string, string> = this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {};
    let url = this.url(path);
    let body: string | undefined;
    if (method === "POST") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = all.toString();
    } else url += `?${all.toString()}`;

    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (method === "GET" && attempt < 2) {
        await sleep(500 * 2 ** attempt);
        return this.request<T>(method, path, params, attempt + 1);
      }
      throw new MetaApiError(`Network error contacting Meta: ${e instanceof Error ? e.message : String(e)}`, 0);
    }
    this.lastUsage = {
      app: parseJsonHeader(res.headers.get("x-app-usage")),
      businessUseCase: parseJsonHeader(res.headers.get("x-business-use-case-usage")),
      adAccount: parseJsonHeader(res.headers.get("x-ad-account-usage")),
      at: new Date(),
    };
    const data = (await res.json().catch(() => null)) as { error?: Record<string, unknown> } | null;
    if (!res.ok || data?.error) {
      const e = (data?.error ?? {}) as Record<string, unknown>;
      const err = new MetaApiError(
        String(e.message ?? `Meta API error (HTTP ${res.status})`),
        res.status,
        typeof e.code === "number" ? e.code : undefined,
        typeof e.error_subcode === "number" ? e.error_subcode : undefined,
        typeof e.type === "string" ? e.type : undefined,
        typeof e.fbtrace_id === "string" ? e.fbtrace_id : undefined,
        typeof e.error_user_title === "string" ? e.error_user_title : undefined,
        typeof e.error_user_msg === "string" ? e.error_user_msg : undefined,
      );
      if (method === "GET" && attempt < 2 && (err.isRateLimit || res.status >= 500)) {
        await sleep(1000 * 2 ** attempt);
        return this.request<T>(method, path, params, attempt + 1);
      }
      throw err;
    }
    return data as T;
  }

  get<T>(path: string, params?: GraphParams) {
    return this.request<T>("GET", path, params);
  }
  post<T>(path: string, params?: GraphParams) {
    return this.request<T>("POST", path, params);
  }
  delete<T>(path: string, params?: GraphParams) {
    return this.request<T>("DELETE", path, params);
  }

  /** Follow cursor pagination up to maxPages (guards against unbounded syncs). */
  async paginate<T>(path: string, params: GraphParams = {}, maxPages = 20): Promise<{ items: T[]; truncated: boolean }> {
    const items: T[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const res = await this.get<{ data: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(path, {
        limit: 100,
        ...params,
        ...(after ? { after } : {}),
      });
      items.push(...(res.data ?? []));
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) return { items, truncated: false };
    }
    return { items, truncated: true };
  }
}

function parseJsonHeader(v: string | null) {
  if (!v) return undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}

/** Normalise "123" / "act_123" → "act_123". */
export function toActId(id: string) {
  return id.startsWith("act_") ? id : `act_${id}`;
}

/** Meta returns money as strings in minor units for budgets ("1500" = 15.00). */
export function minor(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}
