export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "validation_failed"
  | "conflict"
  | "rate_limited"
  | "bad_request"
  | "csrf_failed"
  | "upstream_error"
  | "integration_not_configured"
  | "reauthorization_required"
  | "mfa_required"
  | "mfa_enrollment_required"
  | "internal_error";

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation_failed: 422,
  conflict: 409,
  rate_limited: 429,
  bad_request: 400,
  csrf_failed: 403,
  upstream_error: 502,
  integration_not_configured: 503,
  reauthorization_required: 409,
  mfa_required: 401,
  mfa_enrollment_required: 403,
  internal_error: 500,
};

/** Error safe to show to the client. Anything else is reported as a generic 500. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.status = STATUS[code];
  }
}

export const unauthenticated = (msg = "Authentication required") => new AppError("unauthenticated", msg);
export const forbidden = (msg = "You do not have permission to perform this action") => new AppError("forbidden", msg);
export const notFound = (what = "Resource") => new AppError("not_found", `${what} not found`);
export const conflict = (msg: string) => new AppError("conflict", msg);
export const badRequest = (msg: string, details?: unknown) => new AppError("bad_request", msg, details);
export const validationFailed = (details: unknown, msg = "Validation failed") =>
  new AppError("validation_failed", msg, details);
