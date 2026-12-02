/**
 * Permission catalogue (single source of truth). Synced into the `permissions` table on migrate.
 * Safe to import from client code (no secrets) so the UI can hide controls the user can't use —
 * the server ALWAYS re-checks.
 */
export const PERMISSIONS = {
  // Companies
  "companies.view": { category: "Companies", description: "View assigned companies" },
  "companies.manage": { category: "Companies", description: "Create, edit, deactivate and delete companies" },
  "companies.access_all": { category: "Companies", description: "Access every company in the organization" },
  // Meta
  "meta.view": { category: "Meta", description: "View Meta accounts and connections" },
  "meta.connect": { category: "Meta", description: "Connect, refresh and disconnect Meta accounts" },
  // Campaigns
  "campaigns.view": { category: "Campaigns", description: "View campaigns, ad sets and ads" },
  "campaigns.create": { category: "Campaigns", description: "Create campaigns, ad sets and ads (draft/paused)" },
  "campaigns.edit": { category: "Campaigns", description: "Edit campaigns, ad sets and ads" },
  "campaigns.publish": { category: "Campaigns", description: "Publish / activate ads on Meta" },
  "budgets.manage": { category: "Campaigns", description: "Change budgets and bids" },
  // Creatives
  "creatives.view": { category: "Creatives", description: "View creatives" },
  "creatives.generate": { category: "Creatives", description: "Generate creatives with AI" },
  "creatives.assign": { category: "Creatives", description: "Assign creatives for approval" },
  "creatives.approve": { category: "Creatives", description: "Approve creatives" },
  "creatives.reject": { category: "Creatives", description: "Reject creatives / request revisions" },
  "media.manage": { category: "Creatives", description: "Upload, edit and delete media" },
  // Team
  "members.view": { category: "Team", description: "View team members" },
  "members.manage": { category: "Team", description: "Invite, edit, deactivate members and assign companies" },
  "roles.manage": { category: "Team", description: "Create and edit roles and permissions" },
  // Platform
  "integrations.manage": { category: "Platform", description: "Manage AI and Meta integration settings" },
  "analytics.view": { category: "Platform", description: "View analytics and reports" },
  "data.export": { category: "Platform", description: "Export data (CSV / PDF)" },
  "automation.manage": { category: "Platform", description: "Create and edit automations" },
  "audit.view": { category: "Platform", description: "View audit logs" },
  "settings.manage": { category: "Platform", description: "Manage organization settings" },
} as const satisfies Record<string, { category: string; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

/** Permissions that only make sense org-wide; they are ignored on company-scoped role assignments. */
export const ORG_LEVEL_PERMISSIONS: PermissionKey[] = [
  "companies.access_all",
  "members.manage",
  "roles.manage",
  "integrations.manage",
  "settings.manage",
  "audit.view",
];

export type SystemRoleKey =
  | "super_admin"
  | "admin"
  | "marketing_manager"
  | "creative_manager"
  | "approver"
  | "advertiser"
  | "analyst"
  | "viewer";

const VIEW: PermissionKey[] = ["companies.view", "meta.view", "campaigns.view", "creatives.view", "members.view"];

export const SYSTEM_ROLES: Record<
  SystemRoleKey,
  { name: string; description: string; rank: number; permissions: PermissionKey[] }
> = {
  super_admin: {
    name: "Super Administrator",
    description: "Full access to everything, including roles and organization settings.",
    rank: 0,
    permissions: ALL_PERMISSIONS,
  },
  admin: {
    name: "Administrator",
    description: "Manages companies, members, integrations and all advertising.",
    rank: 10,
    permissions: ALL_PERMISSIONS.filter((p) => p !== "roles.manage" && p !== "settings.manage"),
  },
  marketing_manager: {
    name: "Marketing Manager",
    description: "Runs campaigns and creatives for assigned companies, including publishing.",
    rank: 20,
    permissions: [
      ...VIEW,
      "campaigns.create",
      "campaigns.edit",
      "campaigns.publish",
      "budgets.manage",
      "creatives.generate",
      "creatives.assign",
      "media.manage",
      "analytics.view",
      "data.export",
      "automation.manage",
    ],
  },
  creative_manager: {
    name: "Creative Manager",
    description: "Generates and manages creatives and assigns approvals.",
    rank: 30,
    permissions: [...VIEW, "creatives.generate", "creatives.assign", "media.manage", "analytics.view"],
  },
  approver: {
    name: "Approver",
    description: "Reviews, approves or rejects creatives for assigned companies.",
    rank: 40,
    permissions: [...VIEW, "creatives.approve", "creatives.reject"],
  },
  advertiser: {
    name: "Advertiser",
    description: "Builds and publishes ads from approved creatives.",
    rank: 50,
    permissions: [...VIEW, "campaigns.create", "campaigns.edit", "campaigns.publish", "analytics.view"],
  },
  analyst: {
    name: "Analyst",
    description: "Read-only access to performance data with export.",
    rank: 60,
    permissions: [...VIEW, "analytics.view", "data.export"],
  },
  viewer: {
    name: "Viewer",
    description: "Read-only access to assigned companies.",
    rank: 70,
    permissions: VIEW,
  },
};
