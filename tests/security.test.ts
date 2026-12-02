import { describe, expect, it } from "vitest";
import { hashPassword, passwordPolicyError, verifyPassword } from "@/server/security/password";
import { decryptSecret, encryptSecret, maskSecret } from "@/server/security/crypto";
import { generateToken, hashToken } from "@/server/security/tokens";
import { redact, diff } from "@/server/modules/audit/service";
import { sniffImage } from "@/server/modules/storage";

describe("password hashing", () => {
  it("verifies correct and rejects wrong passwords", async () => {
    const h = await hashPassword("Sup3rSecretPassword");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Sup3rSecretPassword", h)).toBe(true);
    expect(await verifyPassword("wrong-password-1", h)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
  it("salts every hash", async () => {
    expect(await hashPassword("SamePassword123")).not.toBe(await hashPassword("SamePassword123"));
  });
  it("enforces the password policy", () => {
    expect(passwordPolicyError("short1")).toMatch(/12/);
    expect(passwordPolicyError("onlyletterslong")).toMatch(/letters and numbers/);
    expect(passwordPolicyError("GoodPassword42")).toBeNull();
  });
});

describe("secret encryption (AES-256-GCM)", () => {
  it("round-trips and never stores plaintext", () => {
    const enc = encryptSecret("EAAB-meta-token-123", "org-1");
    expect(enc).not.toContain("EAAB");
    expect(decryptSecret(enc, "org-1")).toBe("EAAB-meta-token-123");
  });
  it("uses a random IV", () => {
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
  });
  it("detects tampering and wrong AAD", () => {
    const enc = encryptSecret("secret", "org-1");
    const parts = enc.split(":");
    const ct = Buffer.from(parts[3]!, "base64");
    ct[0] = ct[0]! ^ 0xff;
    parts[3] = ct.toString("base64");
    expect(() => decryptSecret(parts.join(":"), "org-1")).toThrow();
    expect(() => decryptSecret(enc, "org-2")).toThrow();
  });
  it("masks secrets", () => {
    expect(maskSecret("sk-abcdef1234")).toBe("••••1234");
  });
});

describe("tokens", () => {
  it("are high-entropy and hashed deterministically", () => {
    const t = generateToken();
    expect(t.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
    expect(generateToken()).not.toBe(t);
  });
});

describe("audit helpers", () => {
  it("redacts secret-looking keys recursively", () => {
    expect(redact({ name: "a", password: "p", nested: { apiKey: "k", accessToken: "t", ok: 1 } })).toEqual({
      name: "a",
      password: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", accessToken: "[REDACTED]", ok: 1 },
    });
  });
  it("diffs only changed fields", () => {
    expect(diff({ a: 1, b: "x", c: [1] }, { a: 1, b: "y", c: [1] })).toEqual({ prev: { b: "x" }, next: { b: "y" }, changed: true });
  });
});

describe("upload sniffing", () => {
  it("detects real image types by magic bytes and rejects SVG/HTML", () => {
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe("image/png");
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "binary"))).toBe("image/webp");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImage(Buffer.from("<html>"))).toBeNull();
  });
});
