/** Planned-scope content for modules delivered in later phases (requirements §5–§16). */
export interface PhaseModule {
  title: string;
  description: string;
  phase: number;
  scope: string[];
  prerequisites?: string[];
}

const defs = {
  "meta-ads": {
    title: "Meta Ads Manager",
    description: "Manage campaigns, ad sets and ads across every connected ad account.",
    phase: 2,
    scope: ["Campaign / ad set / ad retrieval & sync", "Create, edit, duplicate, pause, resume", "Ad previews per placement", "Publishing wizard with explicit spend confirmation", "Ads default to PAUSED", "Meta API error surfacing"],
    prerequisites: ["Meta developer app (App ID & Secret)", "App Review for ads_management / ads_read", "Business Verification"],
  },
  campaigns: {
    title: "Campaign Management",
    description: "Cross-company campaign table with filters, metrics and actions.",
    phase: 2,
    scope: ["Search, filter, export campaigns", "Budget & schedule editing (audited)", "AI-assisted campaign creation", "Bulk pause/resume with confirmation"],
    prerequisites: ["At least one connected Meta ad account"],
  },
  analytics: {
    title: "Analytics & Reporting",
    description: "Performance reporting across companies, campaigns and creatives.",
    phase: 7,
    scope: ["Daily / weekly / monthly charts", "Company, campaign & creative comparisons", "CSV and PDF exports", "Scheduled reports", "AI analytics assistant grounded in real data"],
    prerequisites: ["Meta connection (Phase 2)", "AI provider (Phase 3) for the assistant"],
  },
  "creative-studio": {
    title: "AI Creative Studio",
    description: "Generate on-brand creatives for many companies from one prompt.",
    phase: 4,
    scope: ["Multi-company selection grid", "Prompt enhancement per company brand", "Multiple formats, sizes and variations", "Background generation queue with retry", "Compliance risk checks (advisory)", "Saves to company media library"],
    prerequisites: ["AI provider API keys (Phase 3)", "Redis queue + worker", "S3-compatible storage"],
  },
  approvals: {
    title: "Creative Approval Center",
    description: "Company-specific creative review and approval workflow.",
    phase: 5,
    scope: ["Approve / reject / request revision", "Comments & annotations", "Version history & comparison", "Re-approval after modification", "Notifications to assigned approvers"],
  },
  media: {
    title: "Media Library",
    description: "Central, company-scoped storage for images and videos.",
    phase: 4,
    scope: ["Upload, preview, download, rename, delete", "Tagging, search and filters", "Versioning & metadata", "Link media to creatives"],
    prerequisites: ["S3 / R2 / Supabase Storage bucket"],
  },
  automation: {
    title: "Automation",
    description: "Workflow engine for generation, approvals, publishing and reporting.",
    phase: 8,
    scope: ["Event & schedule triggers", "Bulk generation workflow", "Scheduled performance reports", "AI recommendations (never auto-spend)", "Run history"],
  },
  "ai-integrations": {
    title: "AI Integrations",
    description: "Connect and configure AI providers for text, image and video.",
    phase: 3,
    scope: ["OpenAI, Anthropic, Gemini adapters", "Encrypted API key storage", "Default models per task type", "Connection tests & usage tracking", "Provider-specific limits"],
    prerequisites: ["API keys from each provider console (chat subscriptions do not include API access)"],
  },
  "meta-integrations": {
    title: "Meta Integrations",
    description: "OAuth connections to Meta Business portfolios and ad accounts.",
    phase: 2,
    scope: ["Connect / reauthorize / disconnect", "Select ad accounts, pages and IG accounts", "Token expiry monitoring", "Permission & limitation status", "Encrypted token storage"],
    prerequisites: ["META_APP_ID / META_APP_SECRET env vars", "OAuth redirect URI registered with Meta"],
  },
} satisfies Record<string, PhaseModule>;

export type PhaseModuleKey = keyof typeof defs;
export const PHASE_MODULES: Record<PhaseModuleKey, PhaseModule> = defs;
