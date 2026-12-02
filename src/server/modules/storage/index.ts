import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { env } from "@/server/config/env";
import { badRequest } from "@/server/http/errors";

/** Object storage abstraction. `local` for dev; `s3` for S3-compatible object storage. */
export interface StorageDriver {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

class LocalDriver implements StorageDriver {
  constructor(private root: string) {}
  private resolve(key: string) {
    const full = path.resolve(this.root, key);
    // Path traversal guard: the resolved path must stay inside the root.
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return full;
  }
  async put(key: string, data: Buffer) {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
  }
  async get(key: string) {
    try {
      return await fs.readFile(this.resolve(key));
    } catch {
      return null;
    }
  }
  async delete(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

/**
 * S3-compatible driver (AWS S3, Cloudflare R2, MinIO, Supabase Storage). Objects are private
 * (no ACLs, never public URLs); the app streams them through access-checked routes.
 */
export class S3Driver implements StorageDriver {
  private client: S3Client;
  constructor(
    private bucket: string,
    private prefix: string,
    private sse: "AES256" | "aws:kms" | undefined,
    config: S3ClientConfig,
  ) {
    this.client = new S3Client(config);
  }
  private key(key: string) {
    if (key.includes("..") || key.startsWith("/")) throw new Error("Invalid storage key");
    return this.prefix ? `${this.prefix.replace(/\/+$/, "")}/${key}` : key;
  }
  async put(key: string, data: Buffer, contentType: string) {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: this.key(key), Body: data, ContentType: contentType, ...(this.sse ? { ServerSideEncryption: this.sse } : {}) }),
    );
  }
  async get(key: string) {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
      if (!res.Body) return null;
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (e instanceof NoSuchKey || status === 404) return null;
      throw e;
    }
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
  }
}

export function s3DriverFromEnv() {
  const e = env();
  return new S3Driver(e.S3_BUCKET!, e.S3_KEY_PREFIX, e.S3_SSE, {
    region: e.S3_REGION,
    endpoint: e.S3_ENDPOINT,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
    ...(e.S3_ACCESS_KEY_ID ? { credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY! } } : {}),
  });
}

let driver: StorageDriver | undefined;
export function storage(): StorageDriver {
  if (driver) return driver;
  const e = env();
  driver = e.STORAGE_DRIVER === "s3" ? s3DriverFromEnv() : new LocalDriver(path.resolve(e.LOCAL_STORAGE_DIR));
  return driver;
}

/** Test hook. */
export function setStorageDriver(d: StorageDriver | undefined) {
  driver = d;
}

export function storageInfo() {
  const e = env();
  return { driver: e.STORAGE_DRIVER, bucket: e.STORAGE_DRIVER === "s3" ? e.S3_BUCKET : null };
}

// ── Upload validation ────────────────────────────────────────────────────────

export const IMAGE_TYPES = {
  "image/png": { ext: "png", magic: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/jpeg": { ext: "jpg", magic: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/webp": {
    ext: "webp",
    magic: (b: Buffer) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP",
  },
} as const;
export type ImageMime = keyof typeof IMAGE_TYPES;

/** Detects the real type from file bytes (the declared MIME/extension is not trusted). SVG is rejected. */
export function sniffImage(buf: Buffer): ImageMime | null {
  for (const [mime, def] of Object.entries(IMAGE_TYPES) as [ImageMime, (typeof IMAGE_TYPES)[ImageMime]][]) {
    if (def.magic(buf)) return mime;
  }
  return null;
}

export async function readImageUpload(file: File | null, maxBytes: number) {
  if (!file || typeof file === "string") throw badRequest("No file provided");
  if (file.size === 0) throw badRequest("File is empty");
  if (file.size > maxBytes) throw badRequest(`File exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = sniffImage(buf);
  if (!mime) throw badRequest("Unsupported file type. Use PNG, JPEG or WebP.");
  return { buf, mime, ext: IMAGE_TYPES[mime].ext };
}

export function objectKey(prefix: string, ext: string) {
  return `${prefix}/${randomUUID()}.${ext}`;
}

export function mimeFromKey(key: string): string {
  const ext = key.split(".").pop();
  return ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "mp4" ? "video/mp4" : ext === "webm" ? "video/webm" : "image/jpeg";
}

export const VIDEO_TYPES = {
  // ISO BMFF: "ftyp" box at offset 4 with an mp4-family brand.
  "video/mp4": { ext: "mp4", magic: (b: Buffer) => b.subarray(4, 8).toString("ascii") === "ftyp" && /^(isom|iso\d|mp4\d|avc1|M4V |MSNV|dash)/.test(b.subarray(8, 12).toString("ascii")) },
  // EBML header; doc type checked loosely.
  "video/webm": { ext: "webm", magic: (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && b.subarray(0, 64).includes(Buffer.from("webm")) },
} as const;
export type VideoMime = keyof typeof VIDEO_TYPES;

export function sniffVideo(buf: Buffer): VideoMime | null {
  for (const [mime, def] of Object.entries(VIDEO_TYPES) as [VideoMime, (typeof VIDEO_TYPES)[VideoMime]][]) {
    if (def.magic(buf)) return mime;
  }
  return null;
}

/** Safe Content-Disposition value (ASCII fallback + RFC 5987 UTF-8 name). */
export function contentDisposition(kind: "inline" | "attachment", filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_").slice(0, 150) || "file";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename.slice(0, 150))}`;
}
