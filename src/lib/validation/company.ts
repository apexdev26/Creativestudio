import { z } from "zod";

/** Shared (client + server) validation for company inputs. */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/[^\s]+$/i.test(v), "Must be an http(s) URL");

const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .optional()
  .nullable()
  .transform((v) => (v ? v.toLowerCase() : null))
  .refine((v) => v === null || z.email().safeParse(v).success, "Invalid email");

/** Meta numeric ids (pages, IG, business). Ad accounts may be given as act_123. */
const metaId = (label: string, allowAct = false) =>
  z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (allowAct ? /^(act_)?\d{5,25}$/ : /^\d{5,25}$/).test(v), `${label} must be numeric${allowAct ? " (optionally prefixed act_)" : ""}`);

export const AI_PROVIDER_KEYS = ["openai", "anthropic", "gemini", "leonardo"] as const;

export const ADVERTISING_OBJECTIVES = [
  "OUTCOME_AWARENESS",
  "OUTCOME_TRAFFIC",
  "OUTCOME_ENGAGEMENT",
  "OUTCOME_LEADS",
  "OUTCOME_APP_PROMOTION",
  "OUTCOME_SALES",
] as const;

export const companyInputSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(160),
  dbaName: optionalText(160),
  website: optionalUrl,
  industry: optionalText(120),
  description: optionalText(4000),
  targetAudience: optionalText(2000),
  serviceArea: optionalText(500),
  primaryContactName: optionalText(160),
  primaryContactEmail: optionalEmail,
  primaryContactPhone: optionalText(40),
  facebookPageId: metaId("Facebook Page ID"),
  instagramAccountId: metaId("Instagram Account ID"),
  metaBusinessId: metaId("Meta Business ID"),
  metaAdAccountId: metaId("Meta Ad Account ID", true),
  advertisingObjectives: z.array(z.enum(ADVERTISING_OBJECTIVES)).max(6).optional().default([]),
  preferredAiProvider: z.enum(AI_PROVIDER_KEYS).optional().nullable().transform((v) => v ?? null),
});
export type CompanyInput = z.input<typeof companyInputSchema>;

export const companyUpdateSchema = companyInputSchema.partial();

const hex = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^#[0-9A-Fa-f]{6}$/.test(v), "Use #RRGGBB");

export const brandInputSchema = z.object({
  primaryColor: hex,
  secondaryColor: hex,
  accentColor: hex,
  fonts: optionalText(300),
  toneOfVoice: optionalText(1000),
  guidelines: optionalText(10000),
  disclaimers: optionalText(5000),
  complianceRules: optionalText(5000),
  doNotUse: optionalText(3000),
});
export type BrandInput = z.input<typeof brandInputSchema>;

export const companyListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["active", "inactive", "all"]).optional().default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
