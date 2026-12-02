/** Creative Studio option catalogues. Client-safe (no server imports); the server validates everything again. */

export const CREATIVE_TYPES = [
  "static_image",
  "multiple_static",
  "carousel",
  "feed",
  "story",
  "ad_copy",
  "headline_only",
  "redesign",
  "existing_variation",
  "video",
  "short_video",
  "reels",
] as const;
export type CreativeType = (typeof CREATIVE_TYPES)[number];

export interface CreativeTypeInfo {
  label: string;
  description: string;
  /** Generates images (vs copy only). */
  image: boolean;
  source?: "media" | "variation";
  available: boolean;
  defaultSizes: string[];
  unavailableReason?: string;
}

const VIDEO_REASON = "Video generation isn't available yet: no video provider adapter is connected. Planned as a later add-on.";

export const CREATIVE_TYPE_INFO: Record<CreativeType, CreativeTypeInfo> = {
  static_image: { label: "Static image", description: "One image per variation", image: true, available: true, defaultSizes: ["1080x1080"] },
  multiple_static: { label: "Multiple static images", description: "Several images per company in every selected size", image: true, available: true, defaultSizes: ["1080x1080", "1080x1350"] },
  carousel: { label: "Carousel", description: "2–10 square cards per variation, each with its own headline", image: true, available: true, defaultSizes: ["1080x1080"] },
  feed: { label: "Feed creative", description: "Feed-optimised image", image: true, available: true, defaultSizes: ["1080x1350"] },
  story: { label: "Story creative", description: "Full-screen 9:16 image for Stories", image: true, available: true, defaultSizes: ["1080x1920"] },
  ad_copy: { label: "Ad copy only", description: "Headline, primary text, description and CTA", image: false, available: true, defaultSizes: [] },
  headline_only: { label: "Headline only", description: "Headlines only", image: false, available: true, defaultSizes: [] },
  redesign: { label: "Creative redesign", description: "Redesign an image from the media library for each company", image: true, source: "media", available: true, defaultSizes: ["1080x1080"] },
  existing_variation: { label: "Existing creative variation", description: "New variations of an existing creative", image: true, source: "variation", available: true, defaultSizes: ["1080x1080"] },
  video: { label: "Video", description: "Video ad", image: false, available: false, defaultSizes: [], unavailableReason: VIDEO_REASON },
  short_video: { label: "Short video", description: "Short video ad", image: false, available: false, defaultSizes: [], unavailableReason: VIDEO_REASON },
  reels: { label: "Reels", description: "Vertical Reels video", image: false, available: false, defaultSizes: [], unavailableReason: VIDEO_REASON },
};

export const CREATIVE_STYLES = [
  "Professional",
  "Modern",
  "Minimalist",
  "Corporate",
  "Healthcare",
  "Emotional",
  "Family-focused",
  "Educational",
  "Promotional",
  "Bold",
  "Premium",
  "Friendly",
  "Trustworthy",
] as const;

export interface SizePreset {
  key: string;
  width: number;
  height: number;
  label: string;
}

export const SIZE_PRESETS: SizePreset[] = [
  { key: "1080x1080", width: 1080, height: 1080, label: "Square" },
  { key: "1080x1350", width: 1080, height: 1350, label: "Portrait feed" },
  { key: "1080x1920", width: 1080, height: 1920, label: "Stories & Reels" },
  { key: "1200x628", width: 1200, height: 628, label: "Landscape" },
  { key: "1080x566", width: 1080, height: 566, label: "Landscape 1.91:1" },
];

export const CUSTOM_SIZE_LIMITS = { min: 200, max: 4096, minRatio: 1 / 3, maxRatio: 3 } as const;

export const APPROVAL_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending: "Pending approval",
  approved: "Approved",
  rejected: "Rejected",
  revision_requested: "Revision requested",
};

export const REQUEST_STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  partial: "Partially failed",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Badge variants for request / generation statuses. */
export const STATUS_VARIANT = {
  pending: "warning",
  queued: "warning",
  processing: "secondary",
  completed: "success",
  partial: "warning",
  failed: "destructive",
  cancelled: "outline",
} as const;

export const APPROVAL_VARIANT = { draft: "outline", pending: "warning", approved: "success", rejected: "destructive", revision_requested: "warning" } as const;

/** Upper bound on image generations per request (cost guard). */
export const MAX_IMAGE_CALLS_PER_REQUEST = 200;
