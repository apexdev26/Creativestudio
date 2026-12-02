import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { env } from "@/server/config/env";

/** 256-bit URL-safe random token (session cookies, invitation links). */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Keyed hash of a token for storage. Using HMAC with SESSION_SECRET (a "pepper") means a leaked
 * database alone cannot be used to forge or look up valid cookies.
 */
export function hashToken(token: string): string {
  return createHmac("sha256", Buffer.from(env().SESSION_SECRET, "base64")).update(token).digest("hex");
}
