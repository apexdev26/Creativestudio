"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, Eye, LoaderCircle, Save, Send, ShieldCheck, Trash, TriangleExclamationPoint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { CAMPAIGN_OBJECTIVES, CTA_TYPES, OPTIMIZATION_GOALS, SPECIAL_AD_CATEGORIES, currencyOffset, formatMinor } from "@/lib/validation/meta";
import { DYNAMIC_PARAMS, PREVIEW_PLACEMENTS, STANDARD_UTM, buildUrlTags } from "@/lib/validation/publishing";
import { MetaStatus, useMetaAction } from "@/components/meta/meta-action";
import { cn } from "@/lib/utils";

const label = (s: string) => s.replace("OUTCOME_", "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/* eslint-disable @typescript-eslint/no-explicit-any */
type Data = any;

interface Issue {
  level: "error" | "warning" | "info";
  field: string;
  message: string;
}

export function AdWizard({ data, objects }: { data: Data; objects: Data }) {
  const router = useRouter();
  const d = data.draft;
  const o = data.options;
  const editable = data.can.edit && (d.status === "draft" || d.status === "failed");
  const cur: string | null = data.currency;
  const off = currencyOffset(cur);

  const [s, setS] = React.useState(() => ({
    adAccountId: d.adAccountId ?? "",
    pageId: d.pageId ?? "",
    instagramAccountId: d.instagramAccountId ?? "",
    campaignMode: d.campaignMode as "existing" | "new",
    campaignId: d.campaignId ?? "",
    newCampaign: d.newCampaign ?? { name: `${d.ad.name} — campaign`, objective: "OUTCOME_TRAFFIC", specialAdCategories: [], budgetMode: "adset", adsetBudgetSharing: false },
    adSetMode: d.adSetMode as "existing" | "new",
    adSetId: d.adSetId ?? "",
    newAdSet: d.newAdSet ?? { name: `${d.ad.name} — ad set`, optimizationGoal: "LINK_CLICKS", billingEvent: "IMPRESSIONS", destinationType: "WEBSITE", targeting: { countries: ["US"], ageMin: 18, ageMax: 65, genders: [], interestIds: [], placements: "automatic", advantageAudience: false } },
    ad: { ...d.ad },
  }));
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [issues, setIssues] = React.useState<Issue[] | null>(d.validation?.issues ?? null);
  const [preview, setPreview] = React.useState<{ format: string; src?: string; error?: string } | null>(null);
  const [confirm, setConfirm] = React.useState<null | { token: string; summary: { steps: string[]; adAccount: string; note: string }; warnings: Issue[] }>(null);
  const [ack, setAck] = React.useState(false);
  const meta = useMetaAction();

  const set = (patch: Partial<typeof s>) => {
    setS((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const setAd = (patch: Partial<typeof s.ad>) => set({ ad: { ...s.ad, ...patch } });
  const setCamp = (patch: Record<string, unknown>) => set({ newCampaign: { ...s.newCampaign, ...patch } });
  const setSet = (patch: Record<string, unknown>) => set({ newAdSet: { ...s.newAdSet, ...patch } });
  const setTarget = (patch: Record<string, unknown>) => set({ newAdSet: { ...s.newAdSet, targeting: { ...s.newAdSet.targeting, ...patch } } });

  const selectedCampaign = o.campaigns.find((c: Data) => c.id === s.campaignId);
  const campaignHasBudget = s.campaignMode === "existing" ? Boolean(selectedCampaign?.dailyBudget || selectedCampaign?.lifetimeBudget) : s.newCampaign.budgetMode === "campaign";
  const special = s.campaignMode === "existing" ? (selectedCampaign?.specialAdCategories?.length ?? 0) > 0 : s.newCampaign.specialAdCategories.length > 0;

  async function save() {
    setBusy("save");
    setError(null);
    try {
      await api(`/api/publish/drafts/${d.id}`, {
        method: "PATCH",
        body: {
          adAccountId: s.adAccountId || null,
          pageId: s.pageId || null,
          instagramAccountId: s.instagramAccountId || null,
          campaignMode: s.campaignMode,
          campaignId: s.campaignMode === "existing" ? s.campaignId || null : null,
          newCampaign: s.campaignMode === "new" ? s.newCampaign : null,
          adSetMode: s.adSetMode,
          adSetId: s.adSetMode === "existing" ? s.adSetId || null : null,
          newAdSet: s.adSetMode === "new" ? { ...s.newAdSet, dailyBudget: campaignHasBudget ? undefined : s.newAdSet.dailyBudget } : null,
          ad: s.ad,
        },
      });
      setDirty(false);
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fieldErrors)[0] ? `${Object.keys(e.fieldErrors)[0]}: ${Object.values(e.fieldErrors)[0]}` : e.message) : "Save failed");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function validate() {
    if (dirty && !(await save())) return;
    setBusy("validate");
    try {
      const r = await api<{ issues: Issue[] }>(`/api/publish/drafts/${d.id}/validate`, { method: "POST" });
      setIssues(r.issues);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Validation failed");
    } finally {
      setBusy(null);
    }
  }

  async function loadPreview(format: string) {
    if (dirty && !(await save())) return;
    setPreview({ format });
    try {
      const r = await api<{ src: string }>(`/api/publish/drafts/${d.id}/preview?format=${format}`);
      setPreview({ format, src: r.src });
    } catch (e) {
      setPreview({ format, error: e instanceof ApiError ? e.message : "Preview failed" });
    }
  }

  async function startPublish() {
    if (dirty && !(await save())) return;
    setBusy("publish");
    setError(null);
    try {
      const r = await api<Data>(`/api/publish/drafts/${d.id}/publish`, { method: "POST", body: {} });
      setAck(false);
      setConfirm({ token: r.confirmationToken, summary: r.summary, warnings: r.warnings ?? [] });
    } catch (e) {
      if (e instanceof ApiError && (e.details as { issues?: Issue[] })?.issues) setIssues((e.details as { issues: Issue[] }).issues);
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function confirmPublish() {
    if (!confirm) return;
    setBusy("confirm");
    setError(null);
    try {
      await api(`/api/publish/drafts/${d.id}/publish`, { method: "POST", body: { confirmationToken: confirm.token } });
      setConfirm(null);
      router.refresh();
    } catch (e) {
      setConfirm(null);
      setError(e instanceof ApiError ? e.message : "Publishing failed");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const asset = (id: string | null) => data.assets.find((a: Data) => a.mediaId === id);
  const feed = asset(s.ad.feedMediaId);
  const finalUrl = s.ad.link ? `${s.ad.link}${s.ad.urlTags ? (s.ad.link.includes("?") ? "&" : "?") + s.ad.urlTags : ""}` : "";
  const errors = (issues ?? []).filter((i) => i.level === "error");

  if (d.status === "published") return <Published data={data} objects={objects} meta={meta} />;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex flex-col gap-4">
        {d.status === "failed" ? <Alert variant="error">Publishing failed: {d.lastError}. Objects already created on Meta are reused when you publish again.</Alert> : null}
        {!data.can.edit ? <Alert variant="info">You can view this draft but need the “Create campaigns” permission for this company to edit or publish it.</Alert> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}

        <Section n={1} title="Account & identity">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Meta ad account" htmlFor="acct">
              <Select id="acct" value={s.adAccountId} disabled={!editable || Boolean(d.progress?.campaignId)} onChange={(e) => set({ adAccountId: e.target.value, campaignId: "", adSetId: "" })}>
                <option value="">Choose…</option>
                {o.adAccounts.map((a: Data) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.actId}){a.connectionStatus !== "active" ? " — reconnect" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Facebook Page" htmlFor="page">
              <Select id="page" value={s.pageId} disabled={!editable} onChange={(e) => set({ pageId: e.target.value })}>
                <option value="">Choose…</option>
                {o.pages.map((p: Data) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Instagram account (optional)" htmlFor="ig">
              <Select id="ig" value={s.instagramAccountId} disabled={!editable} onChange={(e) => set({ instagramAccountId: e.target.value })}>
                <option value="">Use Page identity</option>
                {o.instagramAccounts.map((i: Data) => (
                  <option key={i.id} value={i.id}>
                    @{i.username}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {o.adAccounts.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No ad account is linked to this company. Link one in Meta Integrations.</p> : null}
          {dirty && s.adAccountId !== (d.adAccountId ?? "") ? <p className="mt-2 text-xs text-muted-foreground">Save to load this account&apos;s campaigns.</p> : null}
        </Section>

        <Section n={2} title="Campaign">
          <ModeSwitch value={s.campaignMode} disabled={!editable} onChange={(m) => set({ campaignMode: m, ...(m === "new" ? { adSetMode: "new" as const } : {}) })} />
          {s.campaignMode === "existing" ? (
            o.campaigns.length === 0 ? (
              <p className="text-sm text-muted-foreground">No campaigns synced for this account yet — create a new one or sync the account.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="p-2" />
                      <th className="p-2">Campaign</th>
                      <th className="p-2">Objective</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Budget</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.campaigns.map((c: Data) => (
                      <tr key={c.id} className={cn("border-t", s.campaignId === c.id && "bg-primary/5")}>
                        <td className="p-2">
                          <input type="radio" name="campaign" aria-label={c.name} checked={s.campaignId === c.id} disabled={!editable} onChange={() => set({ campaignId: c.id, adSetId: "" })} />
                        </td>
                        <td className="p-2">
                          {c.name}
                          <span className="block font-mono text-[10px] text-muted-foreground">{c.metaCampaignId}</span>
                        </td>
                        <td className="p-2 text-xs">{label(c.objective ?? "")}</td>
                        <td className="p-2">
                          <MetaStatus status={c.status} effective={c.effectiveStatus} />
                        </td>
                        <td className="p-2 text-xs">{c.dailyBudget ? `${formatMinor(c.dailyBudget, cur)}/day` : c.lifetimeBudget ? `${formatMinor(c.lifetimeBudget, cur)} lifetime` : "Ad set budgets"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Campaign name" htmlFor="cn">
                <Input id="cn" value={s.newCampaign.name} disabled={!editable} onChange={(e) => setCamp({ name: e.target.value })} />
              </Field>
              <Field label="Objective" htmlFor="co">
                <Select id="co" value={s.newCampaign.objective} disabled={!editable} onChange={(e) => setCamp({ objective: e.target.value })}>
                  {CAMPAIGN_OBJECTIVES.map((x) => (
                    <option key={x} value={x}>
                      {label(x)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Budget" htmlFor="cb">
                <Select id="cb" value={s.newCampaign.budgetMode} disabled={!editable || !data.can.budgets} onChange={(e) => setCamp({ budgetMode: e.target.value, dailyBudget: undefined })}>
                  <option value="adset">Budget on the ad set</option>
                  <option value="campaign">Advantage campaign budget</option>
                </Select>
              </Field>
              {s.newCampaign.budgetMode === "campaign" ? (
                <Field label={`Daily campaign budget (${cur ?? "account currency"})`} htmlFor="cbd">
                  <Input id="cbd" inputMode="decimal" disabled={!editable} defaultValue={s.newCampaign.dailyBudget ? s.newCampaign.dailyBudget / off : ""} onChange={(e) => setCamp({ dailyBudget: Number(e.target.value) > 0 ? Math.round(Number(e.target.value) * off) : undefined })} />
                </Field>
              ) : null}
              <fieldset className="sm:col-span-2">
                <legend className="mb-1 text-xs font-medium">Special Ad Categories (housing, employment, credit/financial, politics must be declared)</legend>
                <div className="flex flex-wrap gap-3 text-sm">
                  {SPECIAL_AD_CATEGORIES.map((c) => (
                    <label key={c} className="flex items-center gap-1.5">
                      <Checkbox
                        checked={s.newCampaign.specialAdCategories.includes(c)}
                        disabled={!editable}
                        onChange={(e) => setCamp({ specialAdCategories: e.target.checked ? [...s.newCampaign.specialAdCategories, c] : s.newCampaign.specialAdCategories.filter((x: string) => x !== c) })}
                      />
                      {label(c)}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          )}
        </Section>

        <Section n={3} title="Ad set">
          <ModeSwitch value={s.adSetMode} disabled={!editable || s.campaignMode === "new"} onChange={(m) => set({ adSetMode: m })} />
          {s.adSetMode === "existing" ? (
            !s.campaignId ? (
              <p className="text-sm text-muted-foreground">Choose a campaign first.</p>
            ) : o.adSets.length === 0 ? (
              <p className="text-sm text-muted-foreground">{dirty ? "Save to load this campaign's ad sets." : "No ad sets in this campaign — create a new one."}</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="p-2" />
                      <th className="p-2">Ad set</th>
                      <th className="p-2">Audience</th>
                      <th className="p-2">Placements</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Budget</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.adSets.map((a: Data) => (
                      <tr key={a.id} className={cn("border-t", s.adSetId === a.id && "bg-primary/5")}>
                        <td className="p-2">
                          <input type="radio" name="adset" aria-label={a.name} checked={s.adSetId === a.id} disabled={!editable} onChange={() => set({ adSetId: a.id })} />
                        </td>
                        <td className="p-2">
                          {a.name}
                          <span className="block text-[10px] text-muted-foreground">{label(a.optimizationGoal ?? "")}</span>
                        </td>
                        <td className="p-2 text-xs">{audience(a.targeting)}</td>
                        <td className="p-2 text-xs">{a.targeting?.publisher_platforms ? a.targeting.publisher_platforms.join(", ") : "Advantage+"}</td>
                        <td className="p-2">
                          <MetaStatus status={a.status} effective={a.effectiveStatus} />
                        </td>
                        <td className="p-2 text-xs">{a.dailyBudget ? `${formatMinor(a.dailyBudget, cur)}/day` : a.lifetimeBudget ? formatMinor(a.lifetimeBudget, cur) : "Campaign"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Ad set name" htmlFor="sn">
                <Input id="sn" value={s.newAdSet.name} disabled={!editable} onChange={(e) => setSet({ name: e.target.value })} />
              </Field>
              {campaignHasBudget ? (
                <p className="self-end text-xs text-muted-foreground">Budget comes from the campaign.</p>
              ) : (
                <Field label={`Daily budget (${cur ?? "account currency"})`} htmlFor="sb">
                  <Input id="sb" inputMode="decimal" disabled={!editable || !data.can.budgets} defaultValue={s.newAdSet.dailyBudget ? s.newAdSet.dailyBudget / off : ""} onChange={(e) => setSet({ dailyBudget: Number(e.target.value) > 0 ? Math.round(Number(e.target.value) * off) : undefined })} />
                </Field>
              )}
              <Field label="Optimization goal" htmlFor="sg">
                <Select id="sg" value={s.newAdSet.optimizationGoal} disabled={!editable} onChange={(e) => setSet({ optimizationGoal: e.target.value })}>
                  {OPTIMIZATION_GOALS.map((g) => (
                    <option key={g} value={g}>
                      {label(g)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Countries (ISO codes)" htmlFor="sc">
                <Input
                  id="sc"
                  disabled={!editable}
                  defaultValue={s.newAdSet.targeting.countries.join(", ")}
                  onChange={(e) => setTarget({ countries: e.target.value.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) })}
                />
              </Field>
              <Field label="Ages" htmlFor="sa">
                <div className="flex items-center gap-2">
                  <Input id="sa" type="number" min={18} max={65} disabled={!editable || special} value={s.newAdSet.targeting.ageMin} onChange={(e) => setTarget({ ageMin: Number(e.target.value) })} />
                  –
                  <Input aria-label="Maximum age" type="number" min={18} max={65} disabled={!editable || special} value={s.newAdSet.targeting.ageMax} onChange={(e) => setTarget({ ageMax: Number(e.target.value) })} />
                </div>
              </Field>
              <Field label="Placements" htmlFor="sp">
                <Select
                  id="sp"
                  disabled={!editable}
                  value={s.newAdSet.targeting.placements === "automatic" ? "automatic" : "manual"}
                  onChange={(e) =>
                    setTarget({ placements: e.target.value === "automatic" ? "automatic" : { publisherPlatforms: ["facebook", "instagram"], facebookPositions: ["feed", "story", "facebook_reels"], instagramPositions: ["stream", "story", "reels"] } })
                  }
                >
                  <option value="automatic">Advantage+ placements</option>
                  <option value="manual">Facebook & Instagram feeds, Stories, Reels</option>
                </Select>
              </Field>
              {special ? <p className="text-xs text-muted-foreground sm:col-span-2">Special Ad Category campaigns can&apos;t target by age or gender.</p> : null}
            </div>
          )}
        </Section>

        <Section n={4} title="Ad content, destination & tracking">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Ad name" htmlFor="an">
              <Input id="an" value={s.ad.name} disabled={!editable} onChange={(e) => setAd({ name: e.target.value })} />
            </Field>
            <Field label="Call to action" htmlFor="acta">
              <Select id="acta" value={s.ad.cta} disabled={!editable} onChange={(e) => setAd({ cta: e.target.value })}>
                {CTA_TYPES.map((c) => (
                  <option key={c} value={c}>
                    {label(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`Headline (${s.ad.headline.length})`} htmlFor="ah" className="sm:col-span-2">
              <Input id="ah" value={s.ad.headline} disabled={!editable} onChange={(e) => setAd({ headline: e.target.value })} />
            </Field>
            <Field label={`Primary text (${s.ad.primaryText.length})`} htmlFor="ap" className="sm:col-span-2">
              <Textarea id="ap" rows={3} value={s.ad.primaryText} disabled={!editable} onChange={(e) => setAd({ primaryText: e.target.value })} />
            </Field>
            <Field label="Description" htmlFor="ad" className="sm:col-span-2">
              <Input id="ad" value={s.ad.description} disabled={!editable} onChange={(e) => setAd({ description: e.target.value })} />
            </Field>
            {s.ad.headline !== data.creative.headline || s.ad.primaryText !== data.creative.primaryText ? (
              <p className="text-xs text-amber-700 dark:text-warning sm:col-span-2">Copy differs from the approved creative — these edits aren&apos;t reviewed by the approver.</p>
            ) : null}
            <Field label="Destination URL" htmlFor="al" className="sm:col-span-2">
              <Input id="al" type="url" value={s.ad.link} disabled={!editable} onChange={(e) => setAd({ link: e.target.value })} placeholder="https://" />
            </Field>
            <Field label="Tracking template" htmlFor="at">
              <Select
                id="at"
                disabled={!editable}
                value={s.ad.trackingTemplateId ?? ""}
                onChange={(e) => {
                  const t = o.trackingTemplates.find((x: Data) => x.id === e.target.value);
                  setAd({ trackingTemplateId: t?.id ?? null, urlTags: t ? buildUrlTags(t.params) : s.ad.urlTags });
                }}
              >
                <option value="">Custom</option>
                {o.trackingTemplates.map((t: Data) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isDefault ? " (default)" : ""}
                    {t.companyId ? "" : " · org"}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button type="button" size="sm" variant="outline" disabled={!editable} onClick={() => setAd({ trackingTemplateId: null, urlTags: buildUrlTags(STANDARD_UTM) })}>
                Use standard UTM
              </Button>
              <SaveTemplate companyId={d.companyId} urlTags={s.ad.urlTags} disabled={!editable || !s.ad.urlTags} onSaved={() => router.refresh()} />
            </div>
            <Field label="URL parameters (url_tags)" htmlFor="au" className="sm:col-span-2" hint={`Meta fills dynamic values: ${DYNAMIC_PARAMS.slice(0, 4).join(" ")} …`}>
              <Input id="au" className="font-mono text-xs" value={s.ad.urlTags} disabled={!editable} onChange={(e) => setAd({ urlTags: e.target.value, trackingTemplateId: null })} />
            </Field>
            {finalUrl ? <p className="break-all text-[11px] text-muted-foreground sm:col-span-2">Clicks go to: {finalUrl}</p> : null}
          </div>
          {s.ad.format === "single_image" ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <ImagePick title="Feed image (1:1 / 4:5)" assets={data.assets} value={s.ad.feedMediaId} disabled={!editable} onChange={(m) => setAd({ feedMediaId: m })} required />
              <ImagePick title="Stories & Reels image (9:16, optional)" assets={data.assets} value={s.ad.storyMediaId} disabled={!editable} onChange={(m) => setAd({ storyMediaId: m })} />
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">Carousel: one card per approved card image ({new Set(data.assets.filter((a: Data) => a.role.startsWith("card_")).map((a: Data) => a.role)).size} cards).</p>
          )}
        </Section>

        {editable ? (
          <div className="sticky bottom-2 z-10 flex flex-wrap gap-2 rounded-lg border bg-card/95 p-3 shadow-sm backdrop-blur">
            <Button variant="outline" onClick={save} disabled={!dirty || busy !== null}>
              {busy === "save" ? <LoaderCircle className="animate-spin" /> : <Save />} Save draft
            </Button>
            <Button variant="outline" onClick={validate} disabled={busy !== null}>
              {busy === "validate" ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />} Validate
            </Button>
            <Button onClick={startPublish} disabled={busy !== null}>
              {busy === "publish" ? <LoaderCircle className="animate-spin" /> : <Send />} Review & publish (paused)
            </Button>
            <Button
              variant="ghost"
              className="ml-auto text-destructive"
              disabled={busy !== null}
              onClick={async () => {
                if (!confirm_("Delete this draft? Nothing on Meta is affected.")) return;
                await api(`/api/publish/drafts/${d.id}`, { method: "DELETE" }).catch(() => null);
                router.push("/publishing");
              }}
            >
              <Trash /> Delete draft
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Eye className="size-4" /> Preview
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <LocalPreview ad={s.ad} pageName={o.pages.find((p: Data) => p.id === s.pageId)?.name ?? "Your Page"} image={feed ? `/api/media/${feed.mediaId}/file` : null} />
            <p className="text-xs text-muted-foreground">Approximation. For Meta&apos;s exact rendering per placement (uploads the images to your ad account, creates no ad):</p>
            <div className="flex flex-wrap gap-1.5">
              {PREVIEW_PLACEMENTS.map((p) => (
                <Button key={p.format} size="sm" variant={preview?.format === p.format ? "default" : "outline"} onClick={() => loadPreview(p.format)} disabled={!data.can.edit}>
                  {p.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Checks</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {issues === null ? (
              <p className="text-xs text-muted-foreground">Click Validate to check the draft before publishing.</p>
            ) : issues.length === 0 ? (
              <p className="flex items-center gap-1.5 text-success">
                <CircleCheck className="size-4" /> All checks passed.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {issues.map((i, k) => (
                  <li key={k} className={cn("rounded border-l-2 px-2 py-1 text-xs", i.level === "error" ? "border-destructive bg-destructive/5" : i.level === "warning" ? "border-amber-500 bg-amber-500/5" : "border-muted-foreground/30")}>
                    <span className="font-medium capitalize">{i.level}</span>: {i.message}
                  </li>
                ))}
              </ul>
            )}
            {errors.length === 0 && issues !== null ? <p className="text-xs text-muted-foreground">Warnings don&apos;t block publishing.</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Approved creative</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            <p>
              <Link href={`/approvals/${data.creative.id}`} className="text-primary hover:underline">
                {data.creative.title}
              </Link>
            </p>
            <p className="text-muted-foreground">
              Draft built from approved v{d.creativeVersionNo}; creative is now v{data.creative.currentVersionNo} ({data.creative.approvalStatus}).
            </p>
            {data.creative.compliance?.ai ? <p>AI compliance: {data.creative.compliance.ai.status.replace("_", " ")}</p> : null}
          </CardContent>
        </Card>
      </div>

      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        {preview ? (
          <DialogContent title={PREVIEW_PLACEMENTS.find((p) => p.format === preview.format)?.label ?? "Preview"} description="Rendered by Meta from this draft." className="max-w-lg">
            {preview.error ? (
              <Alert variant="error">{preview.error}</Alert>
            ) : preview.src ? (
              <iframe src={preview.src} title="Meta ad preview" sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" className="h-[620px] w-full rounded border" />
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" /> Asking Meta for a preview…
              </p>
            )}
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && busy === null && setConfirm(null)}>
        {confirm ? (
          <DialogContent title="Publish to Meta?" description={`Ad account: ${confirm.summary.adAccount}`} className="max-w-xl">
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {confirm.summary.steps.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ol>
            <Alert variant="info">{confirm.summary.note}</Alert>
            {confirm.warnings.filter((w) => w.level === "warning").length ? (
              <div className="space-y-1">
                {confirm.warnings
                  .filter((w) => w.level === "warning")
                  .map((w, i) => (
                    <p key={i} className="flex gap-1.5 text-xs text-amber-700 dark:text-warning">
                      <TriangleExclamationPoint className="size-3.5 shrink-0" /> {w.message}
                    </p>
                  ))}
              </div>
            ) : null}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />I reviewed the steps above and want to create these objects on Meta (paused).
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button onClick={confirmPublish} disabled={!ack || busy !== null}>
                {busy === "confirm" ? <LoaderCircle className="animate-spin" /> : <Send />} Publish paused
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

const confirm_ = (m: string) => (typeof window !== "undefined" ? window.confirm(m) : false);

function audience(t: Data) {
  if (!t) return "—";
  const c = t.geo_locations?.countries?.join(", ") ?? "";
  return `${c}${t.age_min ? ` · ${t.age_min}–${t.age_max ?? "65+"}` : ""}`;
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-xs text-primary">{n}</span>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

function ModeSwitch({ value, onChange, disabled }: { value: "existing" | "new"; onChange: (v: "existing" | "new") => void; disabled?: boolean }) {
  return (
    <div className="inline-flex rounded-md border p-0.5 text-sm" role="radiogroup">
      {(["existing", "new"] as const).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} disabled={disabled} onClick={() => onChange(m)} className={cn("rounded px-3 py-1 disabled:opacity-50", value === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>
          {m === "existing" ? "Use existing" : "Create new"}
        </button>
      ))}
    </div>
  );
}

function ImagePick({ title, assets, value, onChange, disabled, required }: { title: string; assets: Data[]; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; required?: boolean }) {
  const list = assets.filter((a) => a.role === "primary");
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium">{title}</p>
      <div className="flex flex-wrap gap-2">
        {!required ? (
          <button type="button" disabled={disabled} onClick={() => onChange(null)} className={cn("flex h-20 w-16 items-center justify-center rounded border text-[10px]", value === null && "ring-2 ring-primary")}>
            None
          </button>
        ) : null}
        {list.map((a) => (
          <button key={a.mediaId} type="button" disabled={disabled} onClick={() => onChange(a.mediaId)} className={cn("overflow-hidden rounded border", value === a.mediaId && "ring-2 ring-primary")} title={a.sizeKey}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/media/${a.mediaId}/file`} alt={a.sizeKey} className="h-20 w-auto bg-muted object-contain" />
            <span className="block text-[10px]">{a.sizeKey}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function LocalPreview({ ad, pageName, image }: { ad: Data; pageName: string; image: string | null }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-white text-[13px] text-neutral-900 shadow-sm">
      <div className="flex items-center gap-2 p-2.5">
        <span className="size-8 rounded-full bg-neutral-200" />
        <div>
          <p className="font-semibold leading-tight">{pageName}</p>
          <p className="text-[11px] text-neutral-500">Sponsored</p>
        </div>
      </div>
      <p className="line-clamp-3 whitespace-pre-line px-2.5 pb-2">{ad.primaryText || "Primary text"}</p>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="w-full bg-neutral-100 object-cover" />
      ) : (
        <div className="aspect-square bg-neutral-100" />
      )}
      <div className="flex items-center justify-between gap-2 bg-neutral-100 p-2.5">
        <div className="min-w-0">
          <p className="truncate text-[11px] uppercase text-neutral-500">{(() => {
            try {
              return new URL(ad.link).hostname;
            } catch {
              return "website";
            }
          })()}</p>
          <p className="truncate font-semibold">{ad.headline || "Headline"}</p>
          {ad.description ? <p className="truncate text-[11px] text-neutral-500">{ad.description}</p> : null}
        </div>
        <span className="shrink-0 rounded bg-neutral-200 px-3 py-1.5 text-[12px] font-semibold">{label(ad.cta)}</span>
      </div>
    </div>
  );
}

function SaveTemplate({ companyId, urlTags, disabled, onSaved }: { companyId: string; urlTags: string; disabled?: boolean; onSaved: () => void }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={disabled || busy}
      onClick={async () => {
        const name = window.prompt("Template name");
        if (!name) return;
        const params = urlTags
          .split("&")
          .filter(Boolean)
          .map((p) => {
            const [key, ...rest] = p.split("=");
            return { key: decodeURIComponent(key ?? ""), value: rest.join("=") };
          });
        setBusy(true);
        try {
          await api("/api/tracking-templates", { method: "POST", body: { name, companyId, params, isDefault: false } });
          onSaved();
        } catch (e) {
          alert(e instanceof ApiError ? e.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      Save as template
    </Button>
  );
}

function Published({ data, objects, meta }: { data: Data; objects: Data; meta: ReturnType<typeof useMetaAction> }) {
  const d = data.draft;
  const rows = [
    { level: "campaign", label: "Campaign", obj: objects?.campaign, metaId: objects?.campaign?.metaCampaignId },
    { level: "adset", label: "Ad set", obj: objects?.adSet, metaId: objects?.adSet?.metaAdSetId },
    { level: "ad", label: "Ad", obj: objects?.ad, metaId: objects?.ad?.metaAdId },
  ];
  const allActive = rows.every((r) => r.obj?.status === "ACTIVE");
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Alert variant="success">
        Published to Meta {d.publishedAt ? `on ${new Date(d.publishedAt).toLocaleString("en-US")}` : ""} — created <strong>PAUSED</strong>. Meta reviews new ads before they can deliver.
      </Alert>
      {meta.error ? <Alert variant="error">{meta.error}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Objects on Meta</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <tbody>
              {rows.map((r) => (
                <tr key={r.level} className="border-b last:border-0">
                  <td className="py-2 pr-2 text-xs text-muted-foreground">{r.label}</td>
                  <td className="py-2 pr-2">
                    {r.obj?.name ?? "—"}
                    <span className="block font-mono text-[10px] text-muted-foreground">{r.metaId}</span>
                  </td>
                  <td className="py-2 pr-2">{r.obj ? <MetaStatus status={r.obj.status} effective={r.obj.effectiveStatus} /> : null}</td>
                  <td className="py-2 text-right">
                    {r.obj && r.obj.status !== "ACTIVE" && data.can.activate ? (
                      <Button size="sm" variant="outline" disabled={meta.busy} onClick={() => meta.run({ action: "set_status", level: r.level, id: r.obj.id, status: "ACTIVE" })}>
                        Activate…
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            {allActive
              ? "Campaign, ad set and ad are active."
              : "Delivery needs the campaign, ad set and ad all active. Each activation shows the spend warning and asks for confirmation."}
            {!data.can.activate ? " You need the 'Publish / activate ads' permission to activate." : ""}
          </p>
          <div className="mt-3 flex gap-3 text-xs">
            <Link href="/meta-ads" className="text-primary hover:underline">
              Open in Meta Ads Manager (this app)
            </Link>
            <Link href={`/approvals/${data.creative.id}`} className="text-primary hover:underline">
              Approved creative
            </Link>
          </div>
        </CardContent>
      </Card>
      {meta.dialog}
    </div>
  );
}
