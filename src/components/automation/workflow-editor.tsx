"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, LoaderCircle, Plus, Save, Trash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardHeader, CardTitle, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { ACTION_INFO, ACTION_TYPES, EVENT_INFO, EVENT_KEYS, WEEKDAYS, type ActionType } from "@/lib/automation-catalog";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Action = { type: ActionType; params: Record<string, any> };
type Trigger = { type: "event"; event: string } | { type: "schedule"; schedule: { frequency: "daily" | "weekly" | "monthly"; hour: number; weekday?: number; dayOfMonth?: number } } | { type: "manual" };
interface Initial {
  name: string;
  description?: string | null;
  companyId: string | null;
  templateKey?: string | null;
  trigger: Trigger;
  actions: Action[];
  isEnabled?: boolean;
}

const PERMS: { key: string; label: string }[] = [
  { key: "members.manage", label: "Administrators" },
  { key: "campaigns.create", label: "Can create campaigns (marketing / advertisers)" },
  { key: "campaigns.edit", label: "Can edit campaigns (marketing managers)" },
  { key: "campaigns.publish", label: "Can publish / activate ads" },
  { key: "budgets.manage", label: "Can manage budgets" },
  { key: "analytics.view", label: "Analysts" },
  { key: "creatives.generate", label: "Creative team" },
  { key: "creatives.approve", label: "Approvers" },
];

const DEFAULT_PARAMS: Record<ActionType, Record<string, any>> = {
  notify: { permissions: ["campaigns.edit"], title: "{{workflow.name}} ran ({{company.name}})", email: false, includeActor: false, userIds: [] },
  submit_for_approval: {},
  create_ad_draft: {},
  sync_meta: {},
  generate_report: { days: 7, includeAiSummary: false },
  analyze_performance: { days: 14, level: "campaign", minSpend: 50, zeroLeadSpend: 100, cplAboveAvgPct: 50, maxCpl: null, minCtr: 0.5, minImpressions: 2000, scaleCplBelowAvgPct: 30, scaleMinLeads: 5, budgetChangePct: 20, includeAi: false, autoApply: { pause: false, budgetDecrease: false } },
};

export function WorkflowEditor({ id, initial, companies, orgWide }: { id?: string; initial: Initial | null; companies: { id: string; name: string }[]; orgWide: boolean }) {
  const router = useRouter();
  const [w, setW] = React.useState<Initial>(
    () =>
      initial ?? {
        name: "",
        description: "",
        companyId: orgWide ? null : (companies[0]?.id ?? null),
        trigger: { type: "event", event: "creative.approved" },
        actions: [{ type: "notify", params: { ...DEFAULT_PARAMS.notify } }],
        isEnabled: true,
      },
  );
  const [busy, setBusy] = React.useState<null | "save" | "delete">(null);
  const [error, setError] = React.useState<string | null>(null);
  const set = (p: Partial<Initial>) => setW((x) => ({ ...x, ...p }));
  const setAction = (i: number, a: Action) => set({ actions: w.actions.map((x, k) => (k === i ? a : x)) });
  const move = (i: number, d: -1 | 1) => {
    const a = [...w.actions];
    const j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j]!, a[i]!];
    set({ actions: a });
  };

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const body = { ...w, description: w.description || null };
      const row = await api<{ id: string }>(id ? `/api/automation/workflows/${id}` : "/api/automation/workflows", { method: id ? "PUT" : "POST", body });
      if (id) router.refresh();
      else router.push(`/automation/workflows/${row.id}`);
    } catch (e) {
      if (e instanceof ApiError) {
        const d = e.details as { formErrors?: string[]; fieldErrors?: Record<string, string[]> } | undefined;
        setError(d?.formErrors?.[0] ?? Object.entries(d?.fieldErrors ?? {}).map(([k, v]) => `${k}: ${v?.[0]}`)[0] ?? e.message);
      } else setError("Save failed");
    } finally {
      setBusy(null);
    }
  }

  const creativeEvent = w.trigger.type === "event" && EVENT_INFO[w.trigger.event as keyof typeof EVENT_INFO]?.hasCreative;

  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Basics</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="wn">
            <Input id="wn" value={w.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} />
          </Field>
          <Field label="Companies" htmlFor="wc" hint={orgWide ? undefined : "Organization-wide workflows need the permission org-wide."}>
            <Select id="wc" value={w.companyId ?? ""} onChange={(e) => set({ companyId: e.target.value || null })}>
              {orgWide ? <option value="">All companies</option> : null}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Description (optional)" htmlFor="wd" className="sm:col-span-2">
            <Textarea id="wd" rows={2} value={w.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={w.isEnabled !== false} onChange={(e) => set({ isEnabled: e.target.checked })} /> Enabled
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Trigger</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <Field label="Type" htmlFor="tt">
            <Select
              id="tt"
              value={w.trigger.type}
              onChange={(e) => {
                const t = e.target.value;
                set({ trigger: t === "event" ? { type: "event", event: "creative.approved" } : t === "schedule" ? { type: "schedule", schedule: { frequency: "daily", hour: 8 } } : { type: "manual" } });
              }}
            >
              <option value="event">When something happens</option>
              <option value="schedule">On a schedule</option>
              <option value="manual">Manually</option>
            </Select>
          </Field>
          {w.trigger.type === "event" ? (
            <Field label="Event" htmlFor="te" className="sm:col-span-2">
              <Select id="te" value={w.trigger.event} onChange={(e) => set({ trigger: { type: "event", event: e.target.value } })}>
                {EVENT_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {EVENT_INFO[k].label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {w.trigger.type === "schedule" ? (
            <>
              <Field label="Frequency" htmlFor="sf">
                <Select
                  id="sf"
                  value={w.trigger.schedule.frequency}
                  onChange={(e) => {
                    const f = e.target.value as "daily" | "weekly" | "monthly";
                    const s = (w.trigger as Extract<Trigger, { type: "schedule" }>).schedule;
                    set({ trigger: { type: "schedule", schedule: { frequency: f, hour: s.hour, ...(f === "weekly" ? { weekday: 1 } : {}), ...(f === "monthly" ? { dayOfMonth: 1 } : {}) } } });
                  }}
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Select>
              </Field>
              <Field label="Time (UTC)" htmlFor="sh">
                <Select id="sh" value={w.trigger.schedule.hour} onChange={(e) => set({ trigger: { type: "schedule", schedule: { ...(w.trigger as Extract<Trigger, { type: "schedule" }>).schedule, hour: Number(e.target.value) } } })}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, "0")}:00
                    </option>
                  ))}
                </Select>
              </Field>
              {w.trigger.schedule.frequency === "weekly" ? (
                <Field label="Day" htmlFor="sw">
                  <Select id="sw" value={w.trigger.schedule.weekday ?? 1} onChange={(e) => set({ trigger: { type: "schedule", schedule: { ...(w.trigger as Extract<Trigger, { type: "schedule" }>).schedule, weekday: Number(e.target.value) } } })}>
                    {WEEKDAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {w.trigger.schedule.frequency === "monthly" ? (
                <Field label="Day of month (1–28)" htmlFor="sd">
                  <Input id="sd" type="number" min={1} max={28} value={w.trigger.schedule.dayOfMonth ?? 1} onChange={(e) => set({ trigger: { type: "schedule", schedule: { ...(w.trigger as Extract<Trigger, { type: "schedule" }>).schedule, dayOfMonth: Number(e.target.value) } } })} />
                </Field>
              ) : null}
            </>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Actions (run in order)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {w.actions.map((a, i) => (
            <div key={i} className="rounded-lg border p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-xs text-primary">{i + 1}</span>
                <Select aria-label={`Action ${i + 1} type`} className="h-8 w-auto text-sm" value={a.type} onChange={(e) => setAction(i, { type: e.target.value as ActionType, params: { ...DEFAULT_PARAMS[e.target.value as ActionType] } })}>
                  {ACTION_TYPES.map((t) => (
                    <option key={t} value={t} disabled={ACTION_INFO[t].needsCreative && !creativeEvent}>
                      {ACTION_INFO[t].label}
                      {ACTION_INFO[t].needsCreative && !creativeEvent ? " (needs a creative event)" : ""}
                    </option>
                  ))}
                </Select>
                <span className="ml-auto flex gap-1">
                  <Button size="icon" variant="ghost" className="size-7" aria-label="Move up" onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7" aria-label="Move down" onClick={() => move(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7" aria-label="Remove action" onClick={() => set({ actions: w.actions.filter((_, k) => k !== i) })} disabled={w.actions.length === 1}>
                    <Trash />
                  </Button>
                </span>
              </div>
              <p className="mb-2 text-xs text-muted-foreground">{ACTION_INFO[a.type].description}</p>
              <ActionParams action={a} onChange={(params) => setAction(i, { ...a, params })} />
            </div>
          ))}
          <Button size="sm" variant="outline" disabled={w.actions.length >= 10} onClick={() => set({ actions: [...w.actions, { type: "notify", params: { ...DEFAULT_PARAMS.notify } }] })}>
            <Plus /> Add action
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy !== null || w.name.trim().length < 2}>
          {busy === "save" ? <LoaderCircle className="animate-spin" /> : <Save />} {id ? "Save changes" : "Create workflow"}
        </Button>
        {id ? (
          <Button
            variant="ghost"
            className="ml-auto text-destructive"
            disabled={busy !== null}
            onClick={async () => {
              if (!window.confirm("Delete this workflow? Its run history is kept.")) return;
              setBusy("delete");
              await api(`/api/automation/workflows/${id}`, { method: "DELETE" }).catch(() => null);
              router.push("/automation");
            }}
          >
            <Trash /> Delete
          </Button>
        ) : null}
      </div>
      {id ? <p className="text-[11px] text-muted-foreground">Saving makes you the workflow owner (runs use your permissions). Changing triggers, actions or scope turns automatic campaign changes off.</p> : null}
    </div>
  );
}

function num(v: any) {
  return v === null || v === undefined ? "" : String(v);
}

function ActionParams({ action, onChange }: { action: Action; onChange: (p: Record<string, any>) => void }) {
  const p = action.params;
  const set = (patch: Record<string, any>) => onChange({ ...p, ...patch });
  if (action.type === "notify") {
    return (
      <div className="grid gap-2">
        <div className="grid gap-1 text-xs sm:grid-cols-2">
          {PERMS.map((x) => (
            <label key={x.key} className="flex items-center gap-1.5">
              <Checkbox checked={(p.permissions ?? []).includes(x.key)} onChange={(e) => set({ permissions: e.target.checked ? [...(p.permissions ?? []), x.key] : (p.permissions ?? []).filter((k: string) => k !== x.key) })} />
              {x.label}
            </label>
          ))}
          <label className="flex items-center gap-1.5">
            <Checkbox checked={Boolean(p.includeActor)} onChange={(e) => set({ includeActor: e.target.checked })} /> Whoever triggered the event
          </label>
        </div>
        <Input aria-label="Notification title" value={p.title ?? ""} onChange={(e) => set({ title: e.target.value })} maxLength={200} />
        <p className="text-[11px] text-muted-foreground">Placeholders: {"{{workflow.name}} {{company.name}} {{creative.title}} {{recommendations.count}}"}</p>
        <Textarea aria-label="Notification body" rows={2} placeholder="Optional message" value={p.body ?? ""} onChange={(e) => set({ body: e.target.value || undefined })} />
        <label className="flex items-center gap-1.5 text-xs">
          <Checkbox checked={Boolean(p.email)} onChange={(e) => set({ email: e.target.checked })} /> Also send email (when email is configured)
        </label>
      </div>
    );
  }
  if (action.type === "generate_report") {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          Period
          <Select aria-label="Report period" className="h-8 w-auto" value={p.days ?? 7} onChange={(e) => set({ days: Number(e.target.value) })}>
            {[7, 14, 30, 90].map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-1.5 text-xs">
          <Checkbox checked={Boolean(p.includeAiSummary)} onChange={(e) => set({ includeAiSummary: e.target.checked })} /> Add AI summary (uses your AI provider)
        </label>
      </div>
    );
  }
  if (action.type === "analyze_performance") {
    const field = (k: string, label: string, opts: { step?: string; nullable?: boolean } = {}) => (
      <Field label={label} htmlFor={`ap-${k}`}>
        <Input id={`ap-${k}`} type="number" step={opts.step ?? "1"} className="h-8" value={num(p[k])} placeholder={opts.nullable ? "off" : undefined} onChange={(e) => set({ [k]: e.target.value === "" && opts.nullable ? null : Number(e.target.value) })} />
      </Field>
    );
    return (
      <div className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Look back (days)" htmlFor="ap-days">
            <Select id="ap-days" className="h-8" value={p.days ?? 14} onChange={(e) => set({ days: Number(e.target.value) })}>
              {[7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Analyse" htmlFor="ap-level">
            <Select id="ap-level" className="h-8" value={p.level ?? "campaign"} onChange={(e) => set({ level: e.target.value })}>
              <option value="campaign">Campaigns</option>
              <option value="ad">Ads</option>
            </Select>
          </Field>
          {field("minSpend", "Ignore below spend")}
          {field("zeroLeadSpend", "Pause if no leads after spend")}
          {field("cplAboveAvgPct", "High CPL: % above average")}
          {field("maxCpl", "…or CPL above (optional)", { nullable: true, step: "0.01" })}
          {field("minCtr", "Low CTR below % (optional)", { nullable: true, step: "0.1" })}
          {field("minImpressions", "…with at least impressions")}
          {field("scaleCplBelowAvgPct", "Scale: CPL % below average")}
          {field("scaleMinLeads", "…with at least leads")}
          {field("budgetChangePct", "Budget change %")}
        </div>
        <label className="flex items-center gap-1.5 text-xs">
          <Checkbox checked={Boolean(p.includeAi)} onChange={(e) => set({ includeAi: e.target.checked })} /> Add AI review (advisory suggestions; uses your AI provider)
        </label>
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs">
          <p className="font-medium">Apply automatically (only after an authorised person turns on automatic changes for this workflow)</p>
          <label className="mt-1 flex items-center gap-1.5">
            <Checkbox checked={Boolean(p.autoApply?.pause)} onChange={(e) => set({ autoApply: { ...(p.autoApply ?? {}), pause: e.target.checked } })} /> Pause campaigns/ads with no results
          </label>
          <label className="mt-1 flex items-center gap-1.5">
            <Checkbox checked={Boolean(p.autoApply?.budgetDecrease)} onChange={(e) => set({ autoApply: { ...(p.autoApply ?? {}), budgetDecrease: e.target.checked } })} /> Decrease budgets of high-CPL campaigns
          </label>
          <p className="mt-1 text-muted-foreground">Budget increases are never applied automatically.</p>
        </div>
      </div>
    );
  }
  return <p className="text-xs text-muted-foreground">No settings.</p>;
}
