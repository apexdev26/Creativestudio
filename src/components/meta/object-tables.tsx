"use client";
import * as React from "react";
import Link from "next/link";
import { Copy, Eye, LoaderCircle, Pause, Play, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, Field, Input, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";
import { MetaStatus, useMetaAction } from "./meta-action";
import { currencyOffset, formatMinor, PREVIEW_FORMATS } from "@/lib/validation/meta";
import { timeAgo } from "@/lib/utils";

type Level = "campaign" | "adset" | "ad";

interface Perms {
  canEdit: boolean;
  canPublish: boolean;
  canBudget: boolean;
  canCreate: boolean;
}

function RowActions({ level, row, perms, currency, run, busy }: { level: Level; row: { id: string; name: string; status: string | null; dailyBudget?: number | null; lifetimeBudget?: number | null }; perms: Perms; currency: string | null; run: ReturnType<typeof useMetaAction>["run"]; busy: boolean }) {
  const [edit, setEdit] = React.useState<"rename" | "budget" | null>(null);
  const [value, setValue] = React.useState("");
  const isActive = row.status === "ACTIVE";
  const hasBudget = level !== "ad" && (row.dailyBudget || row.lifetimeBudget);
  const offset = currencyOffset(currency);
  return (
    <div className="flex justify-end gap-0.5">
      {isActive && perms.canEdit ? (
        <Button variant="ghost" size="icon" title="Pause" aria-label="Pause" disabled={busy} onClick={() => confirm(`Pause ${level} "${row.name}"?`) && run({ action: "set_status", level, id: row.id, status: "PAUSED" })}>
          <Pause />
        </Button>
      ) : null}
      {!isActive && row.status !== "ARCHIVED" && perms.canPublish ? (
        <Button variant="ghost" size="icon" title="Activate (requires confirmation)" aria-label="Activate" disabled={busy} onClick={() => run({ action: "set_status", level, id: row.id, status: "ACTIVE" })}>
          <Play />
        </Button>
      ) : null}
      {perms.canEdit ? (
        <Button variant="ghost" size="icon" title="Rename" aria-label="Rename" onClick={() => { setValue(row.name); setEdit("rename"); }}>
          <Pencil />
        </Button>
      ) : null}
      {hasBudget && perms.canBudget ? (
        <Button variant="ghost" size="sm" className="text-xs" onClick={() => { setValue(String(((row.dailyBudget ?? row.lifetimeBudget ?? 0) / offset).toFixed(offset === 1 ? 0 : 2))); setEdit("budget"); }}>
          Budget
        </Button>
      ) : null}
      {perms.canCreate ? (
        <Button variant="ghost" size="icon" title="Duplicate (created paused)" aria-label="Duplicate" disabled={busy} onClick={() => confirm(`Duplicate ${level} "${row.name}"? The copy is created PAUSED.`) && run({ action: "duplicate", level, id: row.id })}>
          <Copy />
        </Button>
      ) : null}
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent title={edit === "rename" ? `Rename ${level}` : `Change ${row.dailyBudget ? "daily" : "lifetime"} budget`} description={edit === "budget" ? `Amount in ${currency ?? "account currency"}. You'll confirm the spend impact next.` : undefined}>
          <Field label={edit === "rename" ? "Name" : `Budget (${currency ?? ""})`} htmlFor="edit-value">
            <Input id="edit-value" value={value} onChange={(e) => setValue(e.target.value)} inputMode={edit === "budget" ? "decimal" : undefined} />
          </Field>
          <DialogFooter>
            <Button
              onClick={() => {
                if (edit === "rename") run({ action: "rename", level, id: row.id, name: value });
                else {
                  const minor = Math.round(Number(value) * offset);
                  if (!Number.isFinite(minor) || minor <= 0) return alert("Enter a positive amount");
                  run({ action: "update_budget", level, id: row.id, ...(row.dailyBudget ? { dailyBudget: minor } : { lifetimeBudget: minor }) });
                }
                setEdit(null);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export interface CampaignItem {
  id: string;
  name: string;
  metaCampaignId: string;
  objective: string | null;
  status: string | null;
  effectiveStatus: string | null;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  currency: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  ctr: number | null;
  cpl: number | null;
  lastSyncedAt: string | null;
}

const money = (v: number | null, currency: string | null) => {
  if (v === null) return "—";
  try {
    return v.toLocaleString("en-US", { style: "currency", currency: currency ?? "USD" });
  } catch {
    return v.toFixed(2);
  }
};

export function CampaignTable({ rows, accountId, perms }: { rows: CampaignItem[]; accountId: string; perms: Perms }) {
  const { run, busy, error, dialog } = useMetaAction();
  if (rows.length === 0) return <EmptyState title="No campaigns" description="Sync this ad account or create a campaign (created paused)." />;
  return (
    <>
      {error ? <Alert variant="error" className="m-4">{error}</Alert> : null}
      <Table>
        <THead>
          <TR>
            <TH>Campaign</TH>
            <TH>Status</TH>
            <TH className="hidden md:table-cell">Objective</TH>
            <TH className="hidden md:table-cell">Budget</TH>
            <TH className="text-right">Spend (30d)</TH>
            <TH className="hidden text-right lg:table-cell">Impr.</TH>
            <TH className="hidden text-right lg:table-cell">CTR</TH>
            <TH className="hidden text-right lg:table-cell">Leads</TH>
            <TH className="hidden text-right xl:table-cell">CPL</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((c) => (
            <TR key={c.id}>
              <TD>
                <Link href={`/meta-ads?account=${accountId}&tab=adsets&campaign=${c.id}`} className="font-medium hover:underline">
                  {c.name}
                </Link>
                <p className="font-mono text-[11px] text-muted-foreground">{c.metaCampaignId}</p>
              </TD>
              <TD>
                <MetaStatus status={c.status} effective={c.effectiveStatus} />
              </TD>
              <TD className="hidden text-xs md:table-cell">{c.objective?.replace("OUTCOME_", "").toLowerCase() ?? "—"}</TD>
              <TD className="hidden text-xs md:table-cell">{c.dailyBudget ? `${formatMinor(c.dailyBudget, c.currency)}/day` : c.lifetimeBudget ? `${formatMinor(c.lifetimeBudget, c.currency)} lifetime` : "Ad set budgets"}</TD>
              <TD className="text-right tabular-nums">{money(c.spend, c.currency)}</TD>
              <TD className="hidden text-right tabular-nums lg:table-cell">{c.impressions.toLocaleString("en-US")}</TD>
              <TD className="hidden text-right tabular-nums lg:table-cell">{c.ctr === null ? "—" : `${c.ctr.toFixed(2)}%`}</TD>
              <TD className="hidden text-right tabular-nums lg:table-cell">{c.leads}</TD>
              <TD className="hidden text-right tabular-nums xl:table-cell">{money(c.cpl, c.currency)}</TD>
              <TD>
                <RowActions level="campaign" row={c} perms={perms} currency={c.currency} run={run} busy={busy} />
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {dialog}
    </>
  );
}

export interface AdSetItem {
  id: string;
  name: string;
  metaAdSetId: string;
  campaignName: string | null;
  status: string | null;
  effectiveStatus: string | null;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  optimizationGoal: string | null;
  bidStrategy: string | null;
  targetingSummary: string;
}

export function AdSetTable({ rows, accountId, currency, perms }: { rows: AdSetItem[]; accountId: string; currency: string | null; perms: Perms }) {
  const { run, busy, error, dialog } = useMetaAction();
  if (rows.length === 0) return <EmptyState title="No ad sets" />;
  return (
    <>
      {error ? <Alert variant="error" className="m-4">{error}</Alert> : null}
      <Table>
        <THead>
          <TR>
            <TH>Ad set</TH>
            <TH>Status</TH>
            <TH className="hidden md:table-cell">Campaign</TH>
            <TH className="hidden md:table-cell">Budget</TH>
            <TH className="hidden lg:table-cell">Optimization</TH>
            <TH className="hidden xl:table-cell">Audience</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((s) => (
            <TR key={s.id}>
              <TD>
                <Link href={`/meta-ads?account=${accountId}&tab=ads&adset=${s.id}`} className="font-medium hover:underline">
                  {s.name}
                </Link>
                <p className="font-mono text-[11px] text-muted-foreground">{s.metaAdSetId}</p>
              </TD>
              <TD>
                <MetaStatus status={s.status} effective={s.effectiveStatus} />
              </TD>
              <TD className="hidden text-xs md:table-cell">{s.campaignName ?? "—"}</TD>
              <TD className="hidden text-xs md:table-cell">{s.dailyBudget ? `${formatMinor(s.dailyBudget, currency)}/day` : s.lifetimeBudget ? `${formatMinor(s.lifetimeBudget, currency)} lifetime` : "Campaign budget"}</TD>
              <TD className="hidden text-xs lg:table-cell">
                {s.optimizationGoal?.toLowerCase().replace(/_/g, " ") ?? "—"}
                {s.bidStrategy ? <p className="text-muted-foreground">{s.bidStrategy.toLowerCase().replace(/_/g, " ")}</p> : null}
              </TD>
              <TD className="hidden max-w-xs text-xs text-muted-foreground xl:table-cell">{s.targetingSummary}</TD>
              <TD>
                <RowActions level="adset" row={s} perms={perms} currency={currency} run={run} busy={busy} />
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {dialog}
    </>
  );
}

export interface AdItem {
  id: string;
  name: string;
  metaAdId: string;
  adSetName: string | null;
  status: string | null;
  effectiveStatus: string | null;
  metaCreativeId: string | null;
  publishedAt: string | null;
  lastSyncedAt: string | null;
}

export function AdTable({ rows, perms }: { rows: AdItem[]; perms: Perms }) {
  const { run, busy, error, dialog } = useMetaAction();
  const [preview, setPreview] = React.useState<AdItem | null>(null);
  if (rows.length === 0) return <EmptyState title="No ads" />;
  return (
    <>
      {error ? <Alert variant="error" className="m-4">{error}</Alert> : null}
      <Table>
        <THead>
          <TR>
            <TH>Ad</TH>
            <TH>Status</TH>
            <TH className="hidden md:table-cell">Ad set</TH>
            <TH className="hidden lg:table-cell">Published here</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((a) => (
            <TR key={a.id}>
              <TD>
                <p className="font-medium">{a.name}</p>
                <p className="font-mono text-[11px] text-muted-foreground">{a.metaAdId}</p>
              </TD>
              <TD>
                <MetaStatus status={a.status} effective={a.effectiveStatus} />
              </TD>
              <TD className="hidden text-xs md:table-cell">{a.adSetName ?? "—"}</TD>
              <TD className="hidden text-xs text-muted-foreground lg:table-cell">{a.publishedAt ? timeAgo(a.publishedAt) : "—"}</TD>
              <TD>
                <div className="flex justify-end">
                  {a.metaCreativeId ? (
                    <Button variant="ghost" size="icon" title="Preview" aria-label="Preview" onClick={() => setPreview(a)}>
                      <Eye />
                    </Button>
                  ) : null}
                  <RowActions level="ad" row={a} perms={perms} currency={null} run={run} busy={busy} />
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {dialog}
      {preview ? <AdPreviewDialog ad={preview} onClose={() => setPreview(null)} /> : null}
    </>
  );
}

const FORMAT_LABELS: Record<string, string> = {
  DESKTOP_FEED_STANDARD: "Facebook Feed (desktop)",
  MOBILE_FEED_STANDARD: "Facebook Feed (mobile)",
  INSTAGRAM_STANDARD: "Instagram Feed",
  INSTAGRAM_STORY: "Instagram Stories",
  INSTAGRAM_REELS: "Instagram Reels",
  FACEBOOK_STORY_MOBILE: "Facebook Stories",
  FACEBOOK_REELS_MOBILE: "Facebook Reels",
};

export function AdPreviewDialog({ ad, onClose }: { ad: { id: string; name: string }; onClose: () => void }) {
  const [format, setFormat] = React.useState<string>("MOBILE_FEED_STANDARD");
  const [src, setSrc] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    let cancel = false;
    setLoading(true);
    setError(null);
    setSrc(null);
    api<{ src: string }>(`/api/meta/ads/${ad.id}/preview?format=${format}`)
      .then((r) => !cancel && setSrc(r.src))
      .catch((e) => !cancel && setError(e instanceof ApiError ? e.message : "Preview failed"))
      .finally(() => !cancel && setLoading(false));
    return () => {
      cancel = true;
    };
  }, [ad.id, format]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Preview · ${ad.name}`} description="Rendered by Meta for the selected placement." className="max-w-xl">
        <Select value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Placement">
          {PREVIEW_FORMATS.map((f) => (
            <option key={f} value={f}>
              {FORMAT_LABELS[f] ?? f}
            </option>
          ))}
        </Select>
        <div className="flex min-h-[420px] items-center justify-center rounded-md border bg-muted/30">
          {loading ? <LoaderCircle className="size-6 animate-spin text-muted-foreground" /> : null}
          {error ? <p className="p-4 text-center text-sm text-muted-foreground">{error}</p> : null}
          {src ? <iframe src={src} title="Meta ad preview" className="h-[560px] w-full max-w-[540px] border-0" sandbox="allow-scripts allow-same-origin allow-popups" referrerPolicy="no-referrer" /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
