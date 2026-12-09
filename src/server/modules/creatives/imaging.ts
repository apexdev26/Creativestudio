import "server-only";
import sharp, { type OverlayOptions } from "sharp";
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
 * Crop and resize a generated base image to the exact target size, optionally compositing a logo:
 * bottom-right for ads, or larger and top-center for posters (whose layout reserves that space, so the
 * crop is anchored to the top to keep it). Output is high-quality JPEG (Meta-friendly).
 */
export type LogoPosition = "bottom-right" | "top-center" | "top-left";

export async function renderToSize(base: Buffer, width: number, height: number, logo?: Buffer | null, logoPosition: LogoPosition = "bottom-right") {
  const top = logoPosition !== "bottom-right";
  const corner = logoPosition === "top-left";
  let img = sharp(base, { limitInputPixels: MAX_INPUT_PIXELS }).resize(width, height, { fit: "cover", position: top ? "top" : sharp.strategy.attention, kernel: "lanczos3" });
  if (logo) {
    const pad = Math.round(Math.min(width, height) * 0.04);
    const maxW = Math.round(width * (corner ? 0.4 : top ? 0.36 : 0.2));
    const maxH = Math.round(height * (corner ? 0.17 : top ? 0.13 : 0.12));
    const resized = await sharp(logo, { limitInputPixels: MAX_INPUT_PIXELS }).resize(maxW, maxH, { fit: "inside", withoutEnlargement: false }).png().toBuffer({ resolveWithObject: true });
    const left = corner ? pad : top ? Math.round((width - resized.info.width) / 2) : width - resized.info.width - pad;
    const y = top ? pad : height - resized.info.height - pad;
    const layers: OverlayOptions[] = [];
    if (corner) {
      // Info ads: a soft white glow (no visible edges) behind the logo keeps it legible and hides anything
      // the image model drew in the reserved corner, while the photo below stays fully visible.
      const glowW = Math.min(width, Math.round(resized.info.width * 1.45 + pad * 2));
      const glowH = Math.min(height, Math.round(resized.info.height * 1.6 + pad * 2));
      const cx = Math.round(Math.max(0, left) + resized.info.width / 2);
      const cy = Math.round(Math.max(0, y) + resized.info.height / 2);
      const gx = Math.max(0, cx - Math.round(glowW / 2));
      const gy = Math.max(0, cy - Math.round(glowH / 2));
      const glow = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${glowW}" height="${glowH}"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fff" stop-opacity="1"/><stop offset="72%" stop-color="#fff" stop-opacity="0.97"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><ellipse cx="${glowW / 2}" cy="${glowH / 2}" rx="${glowW / 2}" ry="${glowH / 2}" fill="url(#g)"/></svg>`,
      );
      layers.push({ input: glow, left: gx, top: gy });
    }
    layers.push({ input: resized.data, left: Math.max(0, left), top: Math.max(0, y) });
    img = sharp(await img.toBuffer()).composite(layers);
  }
  return img.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
