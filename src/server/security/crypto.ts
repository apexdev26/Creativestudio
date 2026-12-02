import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/server/config/env";

/**
 * AES-256-GCM encryption for secrets at rest (Meta tokens, AI API keys, TOTP seeds, queued email).
 * Format: v1:<ivB64>:<tagB64>:<ciphertextB64>. The version prefix leaves room for future formats.
 * Optional AAD binds ciphertext to its owning record (e.g. organization id) so it can't be swapped.
 *
 * Key rotation: set the new key as ENCRYPTION_KEY and the old one as ENCRYPTION_KEY_PREVIOUS, then run
 * `npm run secrets:rotate` (re-encrypts every stored secret with the new key). Decryption tries the
 * current key first and falls back to the previous key until rotation has finished.
 */
const VERSION = "v1";

function toKey(b64: string): Buffer {
  const k = Buffer.from(b64, "base64");
  if (k.length < 32) throw new Error("Encryption keys must be at least 32 bytes");
  return k.subarray(0, 32);
}

function keys(): Buffer[] {
  const e = env();
  return [toKey(e.ENCRYPTION_KEY), ...(e.ENCRYPTION_KEY_PREVIOUS ? [toKey(e.ENCRYPTION_KEY_PREVIOUS)] : [])];
}

export function encryptSecret(plaintext: string, aad?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys()[0]!, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(":");
}

function decryptWith(key: Buffer, payload: string, aad?: string): string {
  const [version, ivB64, tagB64, ctB64] = payload.split(":");
  if (version !== VERSION || !ivB64 || !tagB64 || ctB64 === undefined) throw new Error("Unsupported secret format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
}

export function decryptSecret(payload: string, aad?: string): string {
  return decryptSecretWithInfo(payload, aad).plaintext;
}

/** Decrypts and reports whether the previous key was needed (i.e. the value still needs re-encrypting). */
export function decryptSecretWithInfo(payload: string, aad?: string): { plaintext: string; usedPreviousKey: boolean } {
  const [current, previous] = keys();
  try {
    return { plaintext: decryptWith(current!, payload, aad), usedPreviousKey: false };
  } catch (e) {
    if (!previous) throw e;
    return { plaintext: decryptWith(previous, payload, aad), usedPreviousKey: true };
  }
}

/** Safe display form of a secret: last 4 characters only. */
export function maskSecret(secret: string): string {
  return secret.length <= 4 ? "••••" : `••••${secret.slice(-4)}`;
}
