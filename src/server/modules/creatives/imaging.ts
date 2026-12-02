import "server-only";
import sharp from "sharp";
import type { ImageMime } from "@/server/modules/storage";

/**
 * Image processing with sharp:
 * - uploads are decoded and re-encoded (strips EXIF/metadata, defeats polyglot files, applies EXIF rotation);
 * - AI output is cropped/resized to the exact ad dimensions and can get the company logo composited.
 */

const MAX_INPUT_PIXELS = 50_000_000;

export type BaseSize = "1024x1024" | "1024x1536" | "1536x1024";

/** Closest native generation size for a target aspect ratio (providers only generate a few sizes). */
export function baseSizeFor(width: number, height: number): BaseSize {
  const r = width / height;
  if (r < 0.85) return "1024x1536";
  if (r > 1.15) return "1536x1024";
  return "1024x1024";
}

export async function imageInfo(buf: Buffer) {
  const m = await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  return { width: m.width ?? null, height: m.height ?? null, format: m.format };
}

/** Re-encode an uploaded image in its own format (metadata stripped). */
export async function normalizeUpload(buf: Buffer, mime: ImageMime) {
  const img = sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
  const out =
    mime === "image/png" ? img.png({ compressionLevel: 9 }) : mime === "image/webp" ? img.webp({ quality: 92 }) : img.jpeg({ quality: 92, mozjpeg: true });
  const { data, info } = await out.toBuffer({ resolveWithObject: true });
  return { buf: data, width: info.width, height: info.height };
}

/**
 * Crop (attention-based) and resize a generated base image to the exact target size, optionally
 * compositing a logo in the bottom-right corner. Output is high-quality JPEG (Meta-friendly).
 */
export async function renderToSize(base: Buffer, width: number, height: number, logo?: Buffer | null) {
  let img = sharp(base, { limitInputPixels: MAX_INPUT_PIXELS }).resize(width, height, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" });
  if (logo) {
    const pad = Math.round(Math.min(width, height) * 0.04);
    const maxW = Math.round(width * 0.2);
    const maxH = Math.round(height * 0.12);
    const resized = await sharp(logo, { limitInputPixels: MAX_INPUT_PIXELS }).resize(maxW, maxH, { fit: "inside", withoutEnlargement: false }).png().toBuffer({ resolveWithObject: true });
    img = sharp(await img.toBuffer()).composite([
      { input: resized.data, left: Math.max(0, width - resized.info.width - pad), top: Math.max(0, height - resized.info.height - pad) },
    ]);
  }
  return img.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
