import { z } from "zod";

/** Automation catalogue: events, actions (with validated params), schedules and the A–E templates. Client-safe. */

export const EVENT_INFO = {
  "creative_request.created": { label: "Bulk creative request submitted", hasCreative: false },
  "creative.generated": { label: "Creative generated", hasCreative: true },
  "creative.submitted": { label: "Creative sent for approval", hasCreative: true },
  "creative.approved": { label: "Creative approved", hasCreative: true },
  "creative.rejected": { label: "Creative rejected", hasCreative: true },
  "creative.revision_requested": { label: "Revision requested", hasCreative: true },
  "ad.published": { label: "Ad published to Meta (paused)", hasCreative: true },
  "approval.overdue": { label: "Approval is overdue", hasCreative: true },
} as const;
export type EventKey = keyof typeof EVENT_INFO;
export const EVENT_KEYS = Object.keys(EVENT_INFO) as [EventKey, ...EventKey[]];

export const scheduleSchema = z
  .object({
    frequency: z.enum(["daily", "weekly", "monthly"]),
    hour: z.coerce.number().int().min(0).max(23),
    weekday: z.coerce.number().int().min(0).max(6).optional(),
    dayOfMonth: z.coerce.number().int().min(1).max(28).optional(),
  })
  .refine((s) => s.frequency !== "weekly" || s.weekday !== undefined, { message: "Choose a weekday", path: ["weekday"] })
  .refine((s) => s.frequency !== "monthly" || s.dayOfMonth !== undefined, { message: "Choose a day of the month", path: ["dayOfMonth"] });

export const triggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("event"), event: z.enum(EVENT_KEYS) }),
  z.object({ type: z.literal("schedule"), schedule: scheduleSchema }),
  z.object({ type: z.literal("manual") }),
]);

const NOTIFY_PERMISSIONS = [
  "members.manage",
  "settings.manage",
  "campaigns.create",
  "campaigns.edit",
  "campaigns.publish",
  "budgets.manage",
  "analytics.view",
  "creatives.generate",
  "creatives.assign",
  "creatives.approve",
] as const;

export const ACTION_SCHEMAS = {
  notify: z.object({
    permissions: z.array(z.enum(NOTIFY_PERMISSIONS)).max(5).default([]),
    userIds: z.array(z.uuid()).max(20).default([]),
    includeActor: z.boolean().default(false),
    title: z.string().trim().min(3).max(200),
    body: z.string().trim().max(1000).optional(),
    email: z.boolean().default(false),
  }),
  submit_for_approval: z.object({}),
  create_ad_draft: z.object({}),
  sync_meta: z.object({}),
  generate_report: z.object({ days: z.coerce.number().int().min(1).max(90).default(7), includeAiSummary: z.boolean().default(false) }),
  analyze_performance: z.object({
    days: z.coerce.number().int().min(3).max(90).default(14),
    level: z.enum(["campaign", "ad"]).default("campaign"),
    minSpend: z.coerce.number().min(0).default(50),
    zeroLeadSpend: z.coerce.number().min(0).default(100),
    cplAboveAvgPct: z.coerce.number().min(10).max(500).default(50),
    maxCpl: z.coerce.number().min(0).nullable().default(null),
    minCtr: z.coerce.number().min(0).max(100).nullable().default(0.5),
    minImpressions: z.coerce.number().int().min(0).default(2000),
    scaleCplBelowAvgPct: z.coerce.number().min(5).max(90).default(30),
    scaleMinLeads: z.coerce.number().int().min(1).default(5),
    budgetChangePct: z.coerce.number().min(5).max(50).default(20),
    includeAi: z.boolean().default(false),
    autoApply: z.object({ pause: z.boolean().default(false), budgetDecrease: z.boolean().default(false) }).default({ pause: false, budgetDecrease: false }),
  }),
} as const;
export type ActionType = keyof typeof ACTION_SCHEMAS;
export const ACTION_TYPES = Object.keys(ACTION_SCHEMAS) as [ActionType, ...ActionType[]];

export const ACTION_INFO: Record<ActionType, { label: string; description: string; needsCreative?: boolean; schedulable?: boolean }> = {
  notify: { label: "Notify people", description: "In-app notification (and optional email) to people holding chosen permissions in the company, specific users, or whoever triggered the event." },
  submit_for_approval: { label: "Assign approver", description: "Send the creative to the company's approver (flagged approvers first).", needsCreative: true },
  create_ad_draft: { label: "Start ad creation", description: "Create an ad draft from the approved creative (nothing is published).", needsCreative: true },
  sync_meta: { label: "Fetch Meta metrics", description: "Sync campaigns and insights for the ad accounts in scope.", schedulable: true },
  generate_report: { label: "Generate performance report", description: "Build the PDF report (optionally with an AI summary) and attach it to the run.", schedulable: true },
  analyze_performance: { label: "Analyse performance", description: "Rule-based checks (high CPL, no leads, low CTR, scaling candidates) and optional AI review → recommendations inbox.", schedulable: true },
};

export const actionSchema = z
  .object({ type: z.enum(ACTION_TYPES), params: z.record(z.string(), z.unknown()).default({}) })
  .transform((a, ctx) => {
    const r = ACTION_SCHEMAS[a.type].safeParse(a.params);
    if (!r.success) {
      ctx.addIssue({ code: "custom", message: `${ACTION_INFO[a.type].label}: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}` });
      return z.NEVER;
    }
    return { type: a.type, params: r.data as Record<string, unknown> };
  });

export const workflowSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional().nullable(),
    companyId: z.uuid().nullable().default(null),
    templateKey: z.string().max(40).optional().nullable(),
    trigger: triggerSchema,
    actions: z.array(actionSchema).min(1, "Add at least one action").max(10),
    isEnabled: z.boolean().default(true),
  })
  .superRefine((w, c) => {
    const creativeEvent = w.trigger.type === "event" && EVENT_INFO[w.trigger.event].hasCreative;
    w.actions.forEach((a, i) => {
      if (ACTION_INFO[a.type].needsCreative && !creativeEvent) c.addIssue({ code: "custom", path: ["actions", i], message: `${ACTION_INFO[a.type].label} needs a creative event trigger` });
    });
    if (w.trigger.type === "event" && (w.trigger.event === "creative.generated" || w.trigger.event === "approval.overdue") && w.actions.some((a) => a.type === "create_ad_draft")) {
      c.addIssue({ code: "custom", path: ["actions"], message: "Ad drafts can only be created from approved creatives (use the 'Creative approved' trigger)" });
    }
  });
export type WorkflowInput = z.input<typeof workflowSchema>;

/** Next run strictly after `from` (UTC). */
export function computeNextRun(s: z.infer<typeof scheduleSchema>, from: Date): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), s.hour, 0, 0));
  const advance = () => {
    if (s.frequency === "daily") d.setUTCDate(d.getUTCDate() + 1);
    else if (s.frequency === "weekly") d.setUTCDate(d.getUTCDate() + 1);
    else d.setUTCMonth(d.getUTCMonth() + 1, s.dayOfMonth!);
  };
  if (s.frequency === "monthly") {
    d.setUTCDate(s.dayOfMonth!);
    if (d <= from) advance();
    return d;
  }
  for (let i = 0; i < 9 && (d <= from || (s.frequency === "weekly" && d.getUTCDay() !== s.weekday)); i++) advance();
  return d;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function describeTrigger(t: z.infer<typeof triggerSchema>) {
  if (t.type === "manual") return "Run manually";
  if (t.type === "event") return `When: ${EVENT_INFO[t.event].label}`;
  const h = `${String(t.schedule.hour).padStart(2, "0")}:00 UTC`;
  return t.schedule.frequency === "daily" ? `Daily at ${h}` : t.schedule.frequency === "weekly" ? `Every ${WEEKDAYS[t.schedule.weekday ?? 1]} at ${h}` : `Monthly on day ${t.schedule.dayOfMonth} at ${h}`;
}

/** Requirements §16 workflows A–E as editable templates. */
export const TEMPLATES: { key: string; name: string; description: string; workflow: Omit<WorkflowInput, "companyId"> }[] = [
  {
    key: "A",
    name: "A · Bulk creative generation → approvals",
    description: "When creatives finish generating, assign each to the company's approver (who is notified).",
    workflow: {
      name: "Assign approvers to generated creatives",
      templateKey: "A",
      trigger: { type: "event", event: "creative.generated" },
      actions: [{ type: "submit_for_approval", params: {} }],
    },
  },
  {
    key: "B",
    name: "B · Creative approved → ad creation",
    description: "Notify the marketing team and start an ad draft from the approved creative.",
    workflow: {
      name: "Approved creative → notify marketing & start ad",
      templateKey: "B",
      trigger: { type: "event", event: "creative.approved" },
      actions: [
        { type: "create_ad_draft", params: {} },
        { type: "notify", params: { permissions: ["campaigns.create"], title: "“{{creative.title}}” was approved — an ad draft is ready ({{company.name}})", email: true } },
      ],
    },
  },
  {
    key: "C",
    name: "C · Ad published → notify",
    description: "When an ad is published to Meta (paused), tell the people who can activate it.",
    workflow: {
      name: "Published ad → ask for activation review",
      templateKey: "C",
      trigger: { type: "event", event: "ad.published" },
      actions: [{ type: "notify", params: { permissions: ["campaigns.publish"], includeActor: true, title: "New paused ad from “{{creative.title}}” is ready for activation review ({{company.name}})", email: true } }],
    },
  },
  {
    key: "D",
    name: "D · Weekly performance report",
    description: "Every Monday: fetch Meta metrics, build the PDF report with an AI summary, notify administrators.",
    workflow: {
      name: "Weekly performance report",
      templateKey: "D",
      trigger: { type: "schedule", schedule: { frequency: "weekly", weekday: 1, hour: 7 } },
      actions: [
        { type: "sync_meta", params: {} },
        { type: "generate_report", params: { days: 7, includeAiSummary: true } },
        { type: "notify", params: { permissions: ["members.manage"], title: "Weekly performance report is ready ({{company.name}})", email: true } },
      ],
    },
  },
  {
    key: "E",
    name: "E · Daily performance recommendations",
    description: "Every day: analyse campaigns and send recommendations to marketing managers. Nothing changes unless you enable automatic actions.",
    workflow: {
      name: "Daily performance recommendations",
      templateKey: "E",
      trigger: { type: "schedule", schedule: { frequency: "daily", hour: 8 } },
      actions: [
        { type: "sync_meta", params: {} },
        { type: "analyze_performance", params: { days: 14 } },
        { type: "notify", params: { permissions: ["campaigns.edit"], title: "{{recommendations.count}} new performance recommendation(s) ({{company.name}})" } },
      ],
    },
  },
];

export const RECOMMENDATION_LABEL: Record<string, string> = {
  pause_ad: "Pause ad",
  pause_campaign: "Pause campaign",
  budget_decrease: "Decrease budget",
  budget_increase: "Increase budget",
  refresh_creative: "Refresh creative",
  investigate: "Investigate",
};

export const RUN_VARIANT = { queued: "warning", running: "secondary", succeeded: "success", partial: "warning", failed: "destructive", skipped: "outline" } as const;
