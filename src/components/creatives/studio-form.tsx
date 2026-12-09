"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Bookmark, Check, ImageIcon, LoaderCircle, Search, Sparkles, Trash, Wand } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoImage } from "@/components/ui/logo-image";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Checkbox, Field, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { CREATIVE_STYLES, CREATIVE_TYPE_INFO, CREATIVE_TYPES, CUSTOM_SIZE_LIMITS, SIZE_PRESETS, type CreativeType } from "@/lib/creative-options";

export interface StudioCompany {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  hasLogo: boolean;
  brandStatus: "complete" | "partial" | "missing";
  brandMissing: string[];
  brand: { primaryColor: string | null; secondaryColor: string | null; accentColor: string | null; toneOfVoice: string | null; disclaimers: string | null; complianceRules: string | null; doNotUse: string | null };
  phone: string | null;
  serviceArea: string | null;
  targetAudience: string | null;
  meta: { adAccounts: number; status: "connected" | "attention" | "none" };
}
export interface StudioProvider {
  key: string;
  name: string;
  configured: boolean;
  defaultModels: Record<string, string | undefined>;
}
export interface StudioModel {
  providerKey: string;
  modelId: string;
  capabilities: string[];
}
interface Plan {
  companies: number;
  variations: number;
  textCalls: number;
  imageCalls: number;
  files: number;
  complianceCalls: number;
}
interface Estimate {
  plan: Plan;
  providers: { text: { provider: string; model: string }; image: { provider: string; model: string } | null; analysis: { provider: string; model: string } | null };
  estimate: { imageCostUsd: number | null; note: string };
}

const BRAND_BADGE = { complete: "success", partial: "warning", missing: "destructive" } as const;

export function StudioForm({
  companies,
  providers,
  models,
  prompts: initialPrompts,
  canAssignAny,
}: {
  companies: StudioCompany[];
  providers: StudioProvider[];
  models: StudioModel[];
  prompts: { id: string; title: string; prompt: string }[];
  canAssignAny: boolean;
}) {
  const router = useRouter();
  const [prompt, setPrompt] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [focus, setFocus] = React.useState<string | null>(companies[0]?.id ?? null);
  const [filter, setFilter] = React.useState("");
  const [type, setType] = React.useState<CreativeType>("static_image");
  const [styles, setStyles] = React.useState<string[]>(["Professional", "Trustworthy"]);
  const [customStyle, setCustomStyle] = React.useState("");
  const [sizes, setSizes] = React.useState<string[]>(["1080x1080"]);
  const [custom, setCustom] = React.useState<{ width: number; height: number }[]>([]);
  const [cw, setCw] = React.useState("");
  const [ch, setCh] = React.useState("");
  const [variations, setVariations] = React.useState(3);
  const [cards, setCards] = React.useState(3);
  const [objective, setObjective] = React.useState("Lead generation");
  const [destinationUrl, setDestinationUrl] = React.useState("");
  const [quality, setQuality] = React.useState<"low" | "medium" | "high">("medium");
  const [useBrand, setUseBrand] = React.useState(true);
  const [overlayLogo, setOverlayLogo] = React.useState(true);
  const [textInImage, setTextInImage] = React.useState<"none" | "headline" | "poster" | "infoad">("none");
  const [extraLine, setExtraLine] = React.useState("");
  const [autoCompliance, setAutoCompliance] = React.useState(false);
  const [submitForApproval, setSubmitForApproval] = React.useState(false);
  const [textProvider, setTextProvider] = React.useState("");
  const [textModel, setTextModel] = React.useState("");
  const [imageProvider, setImageProvider] = React.useState("");
  const [imageModel, setImageModel] = React.useState("");
  const [sourceId, setSourceId] = React.useState("");
  const [sources, setSources] = React.useState<{ id: string; label: string }[]>([]);
  const [prompts, setPrompts] = React.useState(initialPrompts);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<null | "estimate" | "generate" | "enhance" | "save">(null);
  const [estimate, setEstimate] = React.useState<Estimate | null>(null);
  const [enhanced, setEnhanced] = React.useState<{ enhancedPrompt: string; notes: string[]; company: string } | null>(null);

  const info = CREATIVE_TYPE_INFO[type];
  const configured = providers.filter((p) => p.configured);
  const modelsFor = (provider: string, task: string) => models.filter((m) => m.providerKey === provider && m.capabilities.includes(task));

  React.useEffect(() => {
    setSizes(info.defaultSizes.length ? info.defaultSizes : []);
    setSourceId("");
    if (!info.source) return setSources([]);
    const url = info.source === "media" ? "/api/media?kind=image&pageSize=100" : "/api/creatives?limit=100";
    api<{ items?: { id: string; filename: string; companyName: string }[] } & { id: string; title: string; companyName: string }[]>(url)
      .then((r) => {
        if (info.source === "media") setSources((r.items ?? []).map((m) => ({ id: m.id, label: `${m.companyName} — ${m.filename}` })));
        else setSources((r as unknown as { id: string; title: string; companyName: string }[]).map((v) => ({ id: v.id, label: `${v.companyName} — ${v.title}` })));
      })
      .catch(() => setSources([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const visible = companies.filter((c) => c.name.toLowerCase().includes(filter.toLowerCase()));
  const focused = companies.find((c) => c.id === focus) ?? null;

  function toggleCompany(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    setFocus(id);
  }

  function body() {
    return {
      title: title || undefined,
      prompt,
      companyIds: selected,
      creativeType: type,
      styles,
      customStyle: customStyle || undefined,
      sizes: info.image ? [...sizes, ...custom] : [],
      variations,
      cards: type === "carousel" ? cards : undefined,
      objective: objective || undefined,
      destinationUrl: destinationUrl || undefined,
      quality,
      useBrandGuidelines: useBrand,
      overlayLogo: info.image && overlayLogo,
      textInImage,
      extraLine: info.image && textInImage === "infoad" && extraLine.trim() ? extraLine.trim() : undefined,
      autoCompliance,
      submitForApproval,
      sourceMediaId: info.source === "media" ? sourceId || undefined : undefined,
      sourceVariationId: info.source === "variation" ? sourceId || undefined : undefined,
      textProviderKey: textProvider || undefined,
      textModel: textModel || undefined,
      imageProviderKey: info.image ? imageProvider || undefined : undefined,
      imageModel: info.image ? imageModel || undefined : undefined,
    };
  }

  function handleError(e: unknown) {
    if (e instanceof ApiError) {
      setFieldErrors(e.fieldErrors);
      setError(Object.keys(e.fieldErrors).length ? "Please fix the highlighted fields." : e.message);
    } else setError("Something went wrong.");
  }

  async function runEstimate() {
    setError(null);
    setFieldErrors({});
    setBusy("estimate");
    try {
      setEstimate(await api<Estimate>("/api/creative-requests/estimate", { method: "POST", body: body() }));
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    setBusy("generate");
    try {
      const r = await api<{ id: string }>("/api/creative-requests", { method: "POST", body: body() });
      router.push(`/creative-studio/requests/${r.id}`);
    } catch (e) {
      setEstimate(null);
      handleError(e);
      setBusy(null);
    }
  }

  async function enhance() {
    const companyId = focus && selected.includes(focus) ? focus : selected[0];
    if (!companyId) return setError("Select a company to tailor the enhanced prompt to.");
    setError(null);
    setBusy("enhance");
    try {
      const r = await api<{ enhancedPrompt: string; notes: string[] }>("/api/ai/enhance-prompt", {
        method: "POST",
        body: { companyId, prompt, objective, format: info.label, dimensions: sizes.join(", ") || undefined, providerKey: textProvider || undefined, model: textModel || undefined },
      });
      setEnhanced({ ...r, company: companies.find((c) => c.id === companyId)?.name ?? "" });
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function savePrompt() {
    const t = window.prompt("Name this prompt", title || prompt.slice(0, 40));
    if (!t) return;
    setBusy("save");
    try {
      const row = await api<{ id: string; title: string; prompt: string }>("/api/creative-prompts", { method: "POST", body: { title: t, prompt } });
      setPrompts((p) => [row, ...p]);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function deletePrompt(id: string) {
    if (!confirm("Delete this saved prompt?")) return;
    await api(`/api/creative-prompts/${id}`, { method: "DELETE" }).catch(handleError);
    setPrompts((p) => p.filter((x) => x.id !== id));
  }

  function addCustom() {
    const w = Number(cw);
    const h = Number(ch);
    const { min, max, minRatio, maxRatio } = CUSTOM_SIZE_LIMITS;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < min || h < min || w > max || h > max) return setError(`Custom sizes must be whole pixels between ${min} and ${max}.`);
    if (w / h < minRatio || w / h > maxRatio) return setError("Custom aspect ratio must be between 1:3 and 3:1.");
    const key = `${w}x${h}`;
    if (sizes.includes(key) || custom.some((c) => `${c.width}x${c.height}` === key)) return;
    setCustom((c) => [...c, { width: w, height: h }]);
    setCw("");
    setCh("");
  }

  if (!configured.length) {
    return (
      <Alert variant="warning">
        No AI provider is connected. An administrator must add an API key and default models in <a className="underline" href="/ai-integrations">AI Integrations</a> before creatives can be generated.
      </Alert>
    );
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(320px,380px)_minmax(0,1fr)_300px]">
      {/* Left: prompt & options */}
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Request</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="Prompt" htmlFor="prompt" error={fieldErrors.prompt}>
            <Textarea id="prompt" rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Create professional lead-generation creatives promoting Structured Family Caregiving…" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={enhance} disabled={busy !== null || prompt.trim().length < 5}>
              {busy === "enhance" ? <LoaderCircle className="animate-spin" /> : <Wand />} Enhance prompt
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={savePrompt} disabled={busy !== null || prompt.trim().length < 10}>
              <Bookmark /> Save
            </Button>
            {prompts.length ? (
              <Select
                aria-label="Saved prompts"
                className="h-8 w-auto max-w-44 text-xs"
                value=""
                onChange={(e) => {
                  const p = prompts.find((x) => x.id === e.target.value);
                  if (p) {
                    setPrompt(p.prompt);
                    setTitle(p.title);
                  }
                }}
              >
                <option value="">Saved prompts…</option>
                {prompts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>
          <Field label="Request title (optional)" htmlFor="title">
            <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </Field>

          <Field label="Creative type" htmlFor="ctype" error={fieldErrors.creativeType} hint={info.unavailableReason ?? info.description}>
            <Select id="ctype" value={type} onChange={(e) => setType(e.target.value as CreativeType)}>
              {CREATIVE_TYPES.map((t) => (
                <option key={t} value={t} disabled={!CREATIVE_TYPE_INFO[t].available}>
                  {CREATIVE_TYPE_INFO[t].label}
                  {CREATIVE_TYPE_INFO[t].available ? "" : " (not available)"}
                </option>
              ))}
            </Select>
          </Field>

          {info.source ? (
            <Field label={info.source === "media" ? "Image to redesign" : "Creative to vary"} htmlFor="source" error={fieldErrors.sourceMediaId ?? fieldErrors.sourceVariationId}>
              <Select id="source" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">Choose…</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Variations per company" htmlFor="vars">
              <Input id="vars" type="number" min={1} max={10} value={variations} onChange={(e) => setVariations(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} />
            </Field>
            {type === "carousel" ? (
              <Field label="Cards per carousel" htmlFor="cards">
                <Input id="cards" type="number" min={2} max={10} value={cards} onChange={(e) => setCards(Math.max(2, Math.min(10, Number(e.target.value) || 2)))} />
              </Field>
            ) : (
              <Field label="Quality" htmlFor="quality">
                <Select id="quality" value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)}>
                  <option value="low">Fast</option>
                  <option value="medium">Balanced</option>
                  <option value="high">Best</option>
                </Select>
              </Field>
            )}
          </div>

          {info.image ? (
            <div className="flex flex-col gap-2">
              <Label>Sizes</Label>
              <div className="flex flex-wrap gap-1.5">
                {SIZE_PRESETS.map((s) => {
                  const on = sizes.includes(s.key);
                  return (
                    <button
                      key={s.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSizes((x) => (on ? x.filter((k) => k !== s.key) : [...x, s.key]))}
                      className={cn("rounded-md border px-2 py-1 text-xs", on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent")}
                    >
                      {s.width}×{s.height} <span className="opacity-70">{s.label}</span>
                    </button>
                  );
                })}
                {custom.map((c) => (
                  <button key={`${c.width}x${c.height}`} type="button" onClick={() => setCustom((x) => x.filter((y) => y !== c))} className="rounded-md border border-primary bg-primary/10 px-2 py-1 text-xs text-primary" title="Remove">
                    {c.width}×{c.height} ✕
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <Input aria-label="Custom width" placeholder="W" className="h-8 w-20" value={cw} onChange={(e) => setCw(e.target.value)} inputMode="numeric" />
                <span className="text-xs">×</span>
                <Input aria-label="Custom height" placeholder="H" className="h-8 w-20" value={ch} onChange={(e) => setCh(e.target.value)} inputMode="numeric" />
                <Button type="button" size="sm" variant="outline" onClick={addCustom}>
                  Add size
                </Button>
              </div>
              {fieldErrors.sizes ? <p className="text-xs text-destructive">{fieldErrors.sizes}</p> : null}
              {type === "carousel" ? <p className="text-xs text-muted-foreground">Carousel cards use only square or 4:5 sizes.</p> : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <Label>Style</Label>
            <div className="flex flex-wrap gap-1.5">
              {CREATIVE_STYLES.map((s) => {
                const on = styles.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    disabled={!on && styles.length >= 5}
                    onClick={() => setStyles((x) => (on ? x.filter((k) => k !== s) : [...x, s]))}
                    className={cn("rounded-full border px-2.5 py-0.5 text-xs disabled:opacity-40", on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent")}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
            <Input aria-label="Custom style" placeholder="Custom style (optional), e.g. soft natural light, warm tones" value={customStyle} onChange={(e) => setCustomStyle(e.target.value)} maxLength={500} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Objective" htmlFor="objective">
              <Input id="objective" value={objective} onChange={(e) => setObjective(e.target.value)} maxLength={60} />
            </Field>
            <Field label="Destination URL" htmlFor="url" error={fieldErrors.destinationUrl} hint="Default: company website">
              <Input id="url" type="url" value={destinationUrl} onChange={(e) => setDestinationUrl(e.target.value)} placeholder="https://" />
            </Field>
          </div>

          <details className="rounded-md border p-3 text-sm" open={false}>
            <summary className="cursor-pointer text-xs font-medium">AI provider & model</summary>
            <div className="mt-3 grid gap-3">
              <div className="grid grid-cols-2 gap-2">
                <Field label="Copy provider" htmlFor="tp">
                  <Select id="tp" value={textProvider} onChange={(e) => (setTextProvider(e.target.value), setTextModel(""))}>
                    <option value="">Default</option>
                    {configured.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Copy model" htmlFor="tm">
                  <Select id="tm" value={textModel} onChange={(e) => setTextModel(e.target.value)} disabled={!textProvider}>
                    <option value="">Default</option>
                    {modelsFor(textProvider, "text").map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {m.modelId}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {info.image ? (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Image provider" htmlFor="ip">
                    <Select id="ip" value={imageProvider} onChange={(e) => (setImageProvider(e.target.value), setImageModel(""))}>
                      <option value="">Default</option>
                      {configured
                        .filter((p) => p.key !== "anthropic")
                        .map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.name}
                          </option>
                        ))}
                    </Select>
                  </Field>
                  <Field label="Image model" htmlFor="im">
                    <Select id="im" value={imageModel} onChange={(e) => setImageModel(e.target.value)} disabled={!imageProvider}>
                      <option value="">Default</option>
                      {modelsFor(imageProvider, "image").map((m) => (
                        <option key={m.modelId} value={m.modelId}>
                          {m.modelId}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              ) : null}
            </div>
          </details>

          <div className="flex flex-col gap-2 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox checked={useBrand} onChange={(e) => setUseBrand(e.target.checked)} /> Apply each company's brand guidelines
            </label>
            {info.image ? (
              <>
                <label className="flex items-center gap-2">
                  <Checkbox checked={overlayLogo} onChange={(e) => setOverlayLogo(e.target.checked)} /> Place company logo on images
                </label>
                <label className="flex flex-wrap items-center gap-2">
                  <span>Text in image</span>
                  <Select aria-label="Text in image" className="h-8 w-auto" value={textInImage} onChange={(e) => setTextInImage(e.target.value as typeof textInImage)}>
                    <option value="none">No text (photo ad)</option>
                    <option value="headline">Headline only</option>
                    <option value="poster">Greeting poster (headline + line, logo on top)</option>
                    <option value="infoad">Info ad (hook, banner, phone / email / website, logo top-left)</option>
                  </Select>
                </label>
                {textInImage === "infoad" ? (
                  <div className="flex flex-col gap-1 pl-1">
                    <Input
                      aria-label="Extra line on image"
                      placeholder="Extra line on image (optional), e.g. office phone numbers"
                      maxLength={200}
                      value={extraLine}
                      onChange={(e) => setExtraLine(e.target.value)}
                    />
                    <span className="text-xs text-muted-foreground">Phone, email and website come from each company&apos;s profile.</span>
                  </div>
                ) : null}
              </>
            ) : null}
            <label className="flex items-center gap-2">
              <Checkbox checked={autoCompliance} onChange={(e) => setAutoCompliance(e.target.checked)} /> Run AI compliance check after generation
            </label>
            {canAssignAny ? (
              <label className="flex items-center gap-2">
                <Checkbox checked={submitForApproval} onChange={(e) => setSubmitForApproval(e.target.checked)} /> Send to each company's approver when ready
              </label>
            ) : null}
          </div>

          {error ? <Alert variant="error">{error}</Alert> : null}
          <Button onClick={runEstimate} disabled={busy !== null || !info.available}>
            {busy === "estimate" ? <LoaderCircle className="animate-spin" /> : <Sparkles />} Review & generate
            {selected.length ? ` (${selected.length} ${selected.length === 1 ? "company" : "companies"})` : ""}
          </Button>
        </CardContent>
      </Card>

      {/* Main: company grid */}
      <Card className="h-fit">
        <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>Companies</CardTitle>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2 top-2.5 size-3.5 text-muted-foreground" />
              <Input aria-label="Filter companies" className="h-8 w-44 pl-7 text-xs" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelected(selected.length === visible.length ? [] : visible.map((c) => c.id))}>
              {selected.length === visible.length && visible.length ? "Clear" : "Select all"}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {fieldErrors.companyIds ? <p className="mb-2 text-xs text-destructive">{fieldErrors.companyIds}</p> : null}
          {companies.length === 0 ? (
            <p className="text-sm text-muted-foreground">You don&apos;t have generation access to any active company.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((c) => {
                const on = selected.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleCompany(c.id)}
                    className={cn("flex items-start gap-3 rounded-lg border p-3 text-left transition-colors", on ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-accent/50")}
                  >
                    {c.hasLogo ? (
                      <LogoImage src={`/api/companies/${c.id}/logo`} name={c.name} className="size-10 shrink-0 rounded-md border bg-card object-contain" fallbackClassName="bg-muted text-foreground" />
                    ) : (
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-md border bg-muted text-xs font-semibold">{c.name.slice(0, 2).toUpperCase()}</span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1">
                        <span className="truncate text-sm font-medium">{c.name}</span>
                        {on ? <Check className="size-4 shrink-0 text-primary" /> : null}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">{c.website ?? "No website"}</span>
                      <span className="mt-1.5 flex flex-wrap gap-1">
                        <Badge variant={BRAND_BADGE[c.brandStatus]} title={c.brandMissing.length ? `Missing: ${c.brandMissing.join(", ")}` : "Brand profile complete"}>
                          Brand {c.brandStatus}
                        </Badge>
                        <Badge variant={c.meta.status === "connected" ? "success" : c.meta.status === "attention" ? "warning" : "outline"}>
                          {c.meta.status === "none" ? "No Meta account" : c.meta.status === "attention" ? "Meta needs attention" : `Meta · ${c.meta.adAccounts}`}
                        </Badge>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Right: brand info */}
      <Card className="h-fit lg:col-span-2 2xl:col-span-1">
        <CardHeader>
          <CardTitle>Brand information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {focused ? (
            <>
              <p className="font-medium">{focused.name}</p>
              <div className="flex gap-1.5">
                {[focused.brand.primaryColor, focused.brand.secondaryColor, focused.brand.accentColor].filter(Boolean).map((c) => (
                  <span key={c} className="size-6 rounded border" style={{ background: c! }} title={c!} />
                ))}
                {!focused.brand.primaryColor ? <span className="text-xs text-muted-foreground">No brand colors</span> : null}
              </div>
              <InfoRow label="Industry" value={focused.industry} />
              <InfoRow label="Service area" value={focused.serviceArea} />
              <InfoRow label="Audience" value={focused.targetAudience} />
              <InfoRow label="Phone" value={focused.phone} />
              <InfoRow label="Tone" value={focused.brand.toneOfVoice} />
              <InfoRow label="Required disclaimers" value={focused.brand.disclaimers} />
              <InfoRow label="Compliance rules" value={focused.brand.complianceRules} />
              <InfoRow label="Do not use" value={focused.brand.doNotUse} />
              {focused.brandMissing.length ? <Alert variant="warning">Missing: {focused.brandMissing.join(", ")}. Creatives will be less specific to this company.</Alert> : null}
              <a href={`/companies/${focused.id}?tab=brand`} className="text-xs text-primary underline-offset-4 hover:underline">
                Edit brand profile
              </a>
            </>
          ) : (
            <p className="text-muted-foreground">Select a company to see its brand profile.</p>
          )}
        </CardContent>
      </Card>

      <Dialog open={estimate !== null} onOpenChange={(o) => !o && busy !== "generate" && setEstimate(null)}>
        {estimate ? (
          <DialogContent title="Review generation" description="Nothing has been generated yet. Generating calls your AI providers and uses your API credits.">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Companies</dt>
              <dd>{estimate.plan.companies}</dd>
              <dt className="text-muted-foreground">Creatives</dt>
              <dd>{estimate.plan.variations}</dd>
              <dt className="text-muted-foreground">Copy calls</dt>
              <dd>
                {estimate.plan.textCalls} · <span className="font-mono text-xs">{estimate.providers.text.model}</span>
              </dd>
              {estimate.providers.image ? (
                <>
                  <dt className="text-muted-foreground">Image generations</dt>
                  <dd>
                    {estimate.plan.imageCalls} · <span className="font-mono text-xs">{estimate.providers.image.model}</span>
                  </dd>
                  <dt className="text-muted-foreground">Files produced</dt>
                  <dd>{estimate.plan.files}</dd>
                </>
              ) : null}
              {estimate.plan.complianceCalls ? (
                <>
                  <dt className="text-muted-foreground">Compliance checks</dt>
                  <dd>{estimate.plan.complianceCalls}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Est. image cost</dt>
              <dd>{estimate.estimate.imageCostUsd === null ? "Unknown (set the image price in Models & pricing)" : `$${estimate.estimate.imageCostUsd.toFixed(2)}`}</dd>
            </dl>
            <p className="text-xs text-muted-foreground">{estimate.estimate.note}</p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEstimate(null)} disabled={busy === "generate"}>
                Back
              </Button>
              <Button onClick={generate} disabled={busy === "generate"}>
                {busy === "generate" ? <LoaderCircle className="animate-spin" /> : <ImageIcon />} Generate
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={enhanced !== null} onOpenChange={(o) => !o && setEnhanced(null)}>
        {enhanced ? (
          <DialogContent title="Enhanced prompt" description={`Tailored using ${enhanced.company}'s profile. Review before using it — generation still adapts the prompt to every selected company.`} className="max-w-2xl">
            <Textarea rows={10} value={enhanced.enhancedPrompt} onChange={(e) => setEnhanced({ ...enhanced, enhancedPrompt: e.target.value })} />
            {enhanced.notes.length ? (
              <ul className="list-disc pl-5 text-xs text-muted-foreground">
                {enhanced.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setEnhanced(null)}>
                Keep original
              </Button>
              <Button
                onClick={() => {
                  setPrompt(enhanced.enhancedPrompt.slice(0, 4000));
                  setEnhanced(null);
                }}
              >
                Use this prompt
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>

      {prompts.length ? (
        <details className="text-xs text-muted-foreground lg:col-span-2 2xl:col-span-3">
          <summary className="cursor-pointer">Manage saved prompts ({prompts.length})</summary>
          <ul className="mt-2 space-y-1">
            {prompts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded border px-2 py-1">
                <span className="truncate">
                  <span className="font-medium text-foreground">{p.title}</span> — {p.prompt.slice(0, 120)}
                </span>
                <Button variant="ghost" size="sm" onClick={() => deletePrompt(p.id)} aria-label={`Delete ${p.title}`}>
                  <Trash />
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="whitespace-pre-line text-xs">{value.length > 300 ? `${value.slice(0, 300)}…` : value}</p>
    </div>
  );
}
