import type { PermissionKey } from "@/server/modules/rbac/permissions";

export interface NavItem {
  key: string;
  label: string;
  href: string;
  icon: string;
  /** Show only when the user holds this permission somewhere. */
  permission?: PermissionKey;
  /** Phase in which the module is delivered (undefined = available now). */
  phase?: number;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Primary navigation (requirements §3). Icons are resolved in the client sidebar. */
export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { key: "dashboard", label: "Overview Dashboard", href: "/dashboard", icon: "LayoutDashboard" },
      { key: "companies", label: "Companies", href: "/companies", icon: "Building", permission: "companies.view" },
    ],
  },
  {
    label: "Advertising",
    items: [
      { key: "meta-ads", label: "Meta Ads Manager", href: "/meta-ads", icon: "Megaphone", permission: "campaigns.view" },
      { key: "campaigns", label: "Campaign Management", href: "/campaigns", icon: "Target", permission: "campaigns.view" },
      { key: "publishing", label: "Ad Publishing", href: "/publishing", icon: "Send", permission: "campaigns.view" },
      { key: "analytics", label: "Analytics & Reporting", href: "/analytics", icon: "ChartColumn", permission: "analytics.view" },
    ],
  },
  {
    label: "Creative",
    items: [
      { key: "creative-studio", label: "AI Creative Studio", href: "/creative-studio", icon: "Sparkles", permission: "creatives.generate" },
      { key: "approvals", label: "Creative Approval Center", href: "/approvals", icon: "CircleCheck", permission: "creatives.view" },
      { key: "media", label: "Media Library", href: "/media", icon: "Image", permission: "creatives.view" },
      { key: "automation", label: "Automation", href: "/automation", icon: "Workflow", permission: "automation.manage" },
    ],
  },
  {
    label: "Organization",
    items: [
      { key: "team", label: "Team & Members", href: "/team", icon: "Users", permission: "members.view" },
      { key: "ai-integrations", label: "AI Integrations", href: "/ai-integrations", icon: "Bot", permission: "creatives.generate" },
      { key: "meta-integrations", label: "Meta Integrations", href: "/meta-integrations", icon: "Link2", permission: "meta.view" },
      { key: "notifications", label: "Notifications", href: "/notifications", icon: "Bell" },
      { key: "settings", label: "Settings", href: "/settings", icon: "Settings", permission: "members.view" },
      { key: "audit-logs", label: "Audit Logs", href: "/audit-logs", icon: "ScrollText", permission: "audit.view" },
    ],
  },
];
