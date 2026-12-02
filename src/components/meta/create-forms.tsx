"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";
import { CAMPAIGN_OBJECTIVES, CTA_TYPES, OPTIMIZATION_GOALS, SPECIAL_AD_CATEGORIES, currencyOffset } from "@/lib/validation/meta";

const label = (s: string) => s.replace("OUTCOME_", "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function useSubmit(onDone: () => void) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  async function submit(path: string, body: unknown) {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      await api(path, { method: "POST", body });
      onDone();
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setFieldErrors(e.fieldErrors);
      } else setError("Request failed");
    } finally {
      setPending(false);
    }
  }
  return { submit, pending, error, fieldErrors };
}

const PausedNote = () => <Alert variant="info">Created on Meta as <strong>PAUSED</strong>. Nothing is delivered or spent until you activate it and confirm.</Alert>;

function toMinor(v: FormDataEntryValue | null, currency: string | null) {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? Math.round(n * currencyOffset(currency)) : undefined;
}

export function CreateCampaignDialog({ adAccountId, currency, canBudget }: { adAccountId: string; currency: string | null; canBudget: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<"adset" | "campaign">("adset");
  const { submit, pending, error, fieldErrors } = useSubmit(() => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Campaign
        </Button>
      </DialogTrigger>
      <DialogContent title="Create campaign" className="max-w-xl">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            submit("/api/meta/campaigns", {
              adAccountId,
              name: fd.get("name"),
              objective: fd.get("objective"),
              specialAdCategories: fd.getAll("special"),
              budgetMode: mode,
              dailyBudget: mode === "campaign" ? toMinor(fd.get("dailyBudget"), currency) : undefined,
              adsetBudgetSharing: fd.get("sharing") === "on",
            });
          }}
        >
          <PausedNote />
          {error ? <Alert variant="error">{error}</Alert> : null}
          <Field label="Name" htmlFor="c-name" error={fieldErrors.name}>
            <Input id="c-name" name="name" required />
          </Field>
          <Field label="Objective" htmlFor="c-obj">
            <Select id="c-obj" name="objective" defaultValue="OUTCOME_LEADS">
              {CAMPAIGN_OBJECTIVES.map((o) => (
                <option key={o} value={o}>
                  {label(o)}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-xs font-medium">Special Ad Categories (required by Meta if applicable)</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {SPECIAL_AD_CATEGORIES.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <Checkbox name="special" value={s} /> {label(s)}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Budget" htmlFor="c-mode" error={fieldErrors.budgetMode}>
            <Select id="c-mode" value={mode} onChange={(e) => setMode(e.target.value as "adset" | "campaign")} disabled={!canBudget}>
              <option value="adset">Set budgets on each ad set</option>
              <option value="campaign">Advantage campaign budget (daily)</option>
            </Select>
          </Field>
          {mode === "campaign" ? (
            <Field label={`Daily budget (${currency ?? "account currency"})`} htmlFor="c-budget" error={fieldErrors.dailyBudget}>
              <Input id="c-budget" name="dailyBudget" inputMode="decimal" required />
            </Field>
          ) : (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="sharing" /> Allow ad sets to share budget with each other (Meta ad set budget sharing)
            </label>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} Create paused campaign
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateAdSetDialog({
  campaigns,
  pages,
  currency,
  defaultCampaignId,
}: {
  campaigns: { id: string; name: string; hasBudget: boolean; special: boolean }[];
  pages: { id: string; name: string }[];
  currency: string | null;
  defaultCampaignId?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [campaignId, setCampaignId] = React.useState(defaultCampaignId ?? campaigns[0]?.id ?? "");
  const [placements, setPlacements] = React.useState<"automatic" | "manual">("automatic");
  const { submit, pending, error, fieldErrors } = useSubmit(() => setOpen(false));
  const camp = campaigns.find((c) => c.id === campaignId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={campaigns.length === 0}>
          <Plus /> Ad set
        </Button>
      </DialogTrigger>
      <DialogContent title="Create ad set" className="max-w-2xl">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const genders = fd.getAll("gender").map(Number) as (1 | 2)[];
            submit("/api/meta/adsets", {
              campaignId,
              name: fd.get("name"),
              dailyBudget: camp?.hasBudget ? undefined : toMinor(fd.get("dailyBudget"), currency),
              optimizationGoal: fd.get("goal"),
              destinationType: fd.get("destination") || undefined,
              pageId: fd.get("pageId") || undefined,
              targeting: {
                countries: String(fd.get("countries") ?? "")
                  .split(/[\s,]+/)
                  .map((s) => s.trim().toUpperCase())
                  .filter(Boolean),
                ageMin: Number(fd.get("ageMin") || 18),
                ageMax: Number(fd.get("ageMax") || 65),
                genders: genders.length === 1 ? genders : [],
                placements:
                  placements === "automatic"
                    ? "automatic"
                    : { publisherPlatforms: fd.getAll("platform"), facebookPositions: fd.getAll("fbpos"), instagramPositions: fd.getAll("igpos") },
                advantageAudience: fd.get("advantage") === "on",
              },
            });
          }}
        >
          <PausedNote />
          {error ? <Alert variant="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Campaign" htmlFor="s-camp">
              <Select id="s-camp" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Name" htmlFor="s-name" error={fieldErrors.name}>
              <Input id="s-name" name="name" required />
            </Field>
            {!camp?.hasBudget ? (
              <Field label={`Daily budget (${currency ?? "account currency"})`} htmlFor="s-budget" error={fieldErrors.dailyBudget}>
                <Input id="s-budget" name="dailyBudget" inputMode="decimal" required />
              </Field>
            ) : (
              <p className="self-end text-xs text-muted-foreground">Budget comes from the campaign.</p>
            )}
            <Field label="Optimization goal" htmlFor="s-goal">
              <Select id="s-goal" name="goal" defaultValue="LEAD_GENERATION">
                {OPTIMIZATION_GOALS.map((g) => (
                  <option key={g} value={g}>
                    {label(g)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Facebook Page (required for leads)" htmlFor="s-page" error={fieldErrors.pageId}>
              <Select id="s-page" name="pageId" defaultValue={pages[0]?.id ?? ""}>
                <option value="">None</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Destination" htmlFor="s-dest">
              <Select id="s-dest" name="destination" defaultValue="">
                <option value="">Default</option>
                <option value="ON_AD">Instant form (on ad)</option>
                <option value="WEBSITE">Website</option>
                <option value="MESSENGER">Messenger</option>
                <option value="PHONE_CALL">Phone call</option>
              </Select>
            </Field>
          </div>
          <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
            <legend className="px-1 text-xs font-semibold">Audience</legend>
            <Field label="Countries (ISO codes)" htmlFor="s-countries" error={fieldErrors.targeting} className="sm:col-span-3">
              <Input id="s-countries" name="countries" defaultValue="US" placeholder="US, CA" />
            </Field>
            <Field label="Min age" htmlFor="s-agemin">
              <Input id="s-agemin" name="ageMin" type="number" min={18} max={65} defaultValue={18} disabled={camp?.special} />
            </Field>
            <Field label="Max age" htmlFor="s-agemax">
              <Input id="s-agemax" name="ageMax" type="number" min={18} max={65} defaultValue={65} disabled={camp?.special} />
            </Field>
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium">Gender</span>
              <label className="flex items-center gap-2">
                <Checkbox name="gender" value="1" disabled={camp?.special} /> Men
              </label>
              <label className="flex items-center gap-2">
                <Checkbox name="gender" value="2" disabled={camp?.special} /> Women
              </label>
            </div>
            {camp?.special ? <p className="text-xs text-muted-foreground sm:col-span-3">Special Ad Category campaigns can&apos;t target by age or gender.</p> : null}
            <label className="flex items-center gap-2 text-sm sm:col-span-3">
              <Checkbox name="advantage" /> Let Meta expand the audience (Advantage+ audience)
            </label>
          </fieldset>
          <fieldset className="flex flex-col gap-2 rounded-md border p-3">
            <legend className="px-1 text-xs font-semibold">Placements</legend>
            <Select value={placements} onChange={(e) => setPlacements(e.target.value as "automatic" | "manual")} aria-label="Placement mode">
              <option value="automatic">Advantage+ placements (recommended)</option>
              <option value="manual">Manual placements</option>
            </Select>
            {placements === "manual" ? (
              <div className="grid gap-2 text-sm sm:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium">Platforms</span>
                  {["facebook", "instagram"].map((p) => (
                    <label key={p} className="flex items-center gap-2">
                      <Checkbox name="platform" value={p} defaultChecked /> {p}
                    </label>
                  ))}
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium">Facebook</span>
                  {["feed", "story", "facebook_reels"].map((p) => (
                    <label key={p} className="flex items-center gap-2">
                      <Checkbox name="fbpos" value={p} defaultChecked /> {p.replace("facebook_", "")}
                    </label>
                  ))}
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium">Instagram</span>
                  {["stream", "story", "reels"].map((p) => (
                    <label key={p} className="flex items-center gap-2">
                      <Checkbox name="igpos" value={p} defaultChecked /> {p === "stream" ? "feed" : p}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button type="submit" disabled={pending || !campaignId}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} Create paused ad set
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateAdDialog({
  adSets,
  pages,
  instagramAccounts,
  defaultAdSetId,
}: {
  adSets: { id: string; name: string }[];
  pages: { id: string; name: string }[];
  instagramAccounts: { id: string; username: string | null }[];
  defaultAdSetId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    const fd = new FormData(e.currentTarget);
    const data = {
      adSetId: fd.get("adSetId"),
      name: fd.get("name"),
      pageId: fd.get("pageId"),
      instagramAccountId: fd.get("igId") || undefined,
      primaryText: fd.get("primaryText"),
      headline: fd.get("headline"),
      description: fd.get("description") || undefined,
      link: fd.get("link"),
      cta: fd.get("cta"),
      urlTags: fd.get("urlTags") || undefined,
      imageUrl: fd.get("imageUrl") || undefined,
    };
    const body = new FormData();
    body.append("data", JSON.stringify(data));
    const img = fd.get("image");
    if (img instanceof File && img.size > 0) body.append("image", img);
    try {
      await api("/api/meta/ads", { method: "POST", body });
      setOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setFieldErrors(err.fieldErrors);
      } else setError("Request failed");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={adSets.length === 0 || pages.length === 0} title={pages.length === 0 ? "Link a Facebook Page to this company first" : undefined}>
          <Plus /> Ad
        </Button>
      </DialogTrigger>
      <DialogContent title="Create ad (single image)" description="Creates the creative and ad on Meta. Preview it from the Ads tab before activating." className="max-w-2xl">
        <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
          <PausedNote />
          {error ? <Alert variant="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Ad set" htmlFor="a-adset">
              <Select id="a-adset" name="adSetId" defaultValue={defaultAdSetId ?? adSets[0]?.id}>
                {adSets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Ad name" htmlFor="a-name" error={fieldErrors.name}>
              <Input id="a-name" name="name" required />
            </Field>
            <Field label="Facebook Page" htmlFor="a-page">
              <Select id="a-page" name="pageId">
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Instagram account" htmlFor="a-ig">
              <Select id="a-ig" name="igId" defaultValue="">
                <option value="">Use Page identity</option>
                {instagramAccounts.map((i) => (
                  <option key={i.id} value={i.id}>
                    @{i.username}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Primary text" htmlFor="a-text" error={fieldErrors.primaryText}>
            <Textarea id="a-text" name="primaryText" rows={3} required />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Headline" htmlFor="a-headline" error={fieldErrors.headline}>
              <Input id="a-headline" name="headline" required />
            </Field>
            <Field label="Description" htmlFor="a-desc">
              <Input id="a-desc" name="description" />
            </Field>
            <Field label="Destination URL" htmlFor="a-link" error={fieldErrors.link}>
              <Input id="a-link" name="link" type="url" placeholder="https://" required />
            </Field>
            <Field label="Call to action" htmlFor="a-cta">
              <Select id="a-cta" name="cta" defaultValue="LEARN_MORE">
                {CTA_TYPES.map((c) => (
                  <option key={c} value={c}>
                    {label(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Tracking parameters (URL tags)" htmlFor="a-tags" error={fieldErrors.urlTags} hint="e.g. utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}" className="sm:col-span-2">
              <Input id="a-tags" name="urlTags" />
            </Field>
            <Field label="Image (PNG/JPEG/WebP)" htmlFor="a-image">
              <Input id="a-image" name="image" type="file" accept="image/png,image/jpeg,image/webp" className="py-1" />
            </Field>
            <Field label="…or public image URL" htmlFor="a-imgurl" error={fieldErrors.imageUrl}>
              <Input id="a-imgurl" name="imageUrl" type="url" placeholder="https://" />
            </Field>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} Create paused ad
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
