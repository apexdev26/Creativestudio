"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, History, ImagePlus, LoaderCircle, RefreshCw, Save, Send, ShieldCheck, Trash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { CTA_TYPES } from "@/lib/validation/meta";
import { APPROVAL_STATUS_LABEL, APPROVAL_VARIANT, CREATIVE_TYPE_INFO, STATUS_VARIANT, type CreativeType } from "@/lib/creative-options";
import { formatDateTime } from "@/lib/utils";
import { ApproverSelect, useApprovers } from "./request-actions";

interface Asset {
  mediaId: string;
  role: string;
  sizeKey: string;
  width: number;
  height: number;
}
interface Finding {
  area: string;
  severity: "info" | "warning" | "high";
  issue: string;
  suggestion: string;
}
interface Compliance {
  ai?: { status: string; summary: string; findings: Finding[]; missingDisclaimers: string[]; provider: string; model: string; checkedAt: string; versionNo: number };
  manual?: { status: string; note: string; reviewedByName: string; reviewedAt: string; versionNo: number };
}
export interface CreativeView {
  id: string;
  companyId: string;
  companyName: string;
  creativeType: CreativeType;
  title: string;
  headline: string;
  primaryText: string;
  description: string;
  cta: string;
  destinationUrl: string | null;
  notes: string | null;
  imagePrompt: string | null;
  cards: { headline: string; description: string; imagePrompt: string }[] | null;
  generationStatus: string;
  generationError: string | null;
  approvalStatus: string;
  currentVersionNo: number;
  compliance: Compliance;
  complianceDisclaimer: string;
  textProviderKey: string | null;
  textModel: string | null;
  imageProviderKey: string | null;
  imageModel: string | null;
  createdAt: string;
  assets: Asset[];
  versions: {
    id: string;
    versionNo: number;
    changeNote: string | null;
    createdAt: string;
    createdByName: string | null;
    content: { title: string; headline: string; primaryText: string; description: string; cta: string; destinationUrl: string | null; notes: string | null; imagePrompt: string | null; cards: { headline: string; description: string; imagePrompt: string }[] | null };
    assets: { mediaId: string; role: string; sizeKey: string }[];
  }[];
  approver: { id: string; name: string; email: string } | null;
  brand: { primaryColor: string | null; secondaryColor: string | null; accentColor: string | null; toneOfVoice: string | null; disclaimers: string | null; complianceRules: string | null; doNotUse: string | null } | null;
  company: { website: string | null; phone: string | null } | null;
  request: { id: string; title: string } | null;
  permissions: { edit: boolean; assign: boolean; review: boolean; media: boolean };
}

const RISK: Record<string, "success" | "warning" | "destructive"> = { pass: "success", needs_review: "warning", high_risk: "destructive" };

export function CreativeEditor({ c }: { c: CreativeView }) {
  const router = useRouter();
  const busyGen = ["pending", "queued", "processing"].includes(c.generationStatus);
  const editable = c.permissions.edit && !busyGen;
  const [form, setForm] = React.useState({ title: c.title, headline: c.headline, primaryText: c.primaryText, description: c.description, cta: c.cta, destinationUrl: c.destinationUrl ?? "", notes: c.notes ?? "", imagePrompt: c.imagePrompt ?? "" });
  const [cards, setCards] = React.useState(c.cards ?? []);
  const [changeNote, setChangeNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [compliance, setCompliance] = React.useState(c.compliance);
  const [manual, setManual] = React.useState({ status: "pass", note: "" });
  const [submitOpen, setSubmitOpen] = React.useState(false);
  const [approverId, setApproverId] = React.useState("");
  const [pickFor, setPickFor] = React.useState<Asset | null>(null);
  const approvers = useApprovers(c.companyId, submitOpen);

  const dirty =
    form.title !== c.title ||
    form.headline !== c.headline ||
    form.primaryText !== c.primaryText ||
    form.description !== c.description ||
    form.cta !== c.cta ||
    form.destinationUrl !== (c.destinationUrl ?? "") ||
    form.notes !== (c.notes ?? "") ||
    form.imagePrompt !== (c.imagePrompt ?? "") ||
    JSON.stringify(cards) !== JSON.stringify(c.cards ?? []);

  async function run<T>(key: string, fn: () => Promise<T>, after?: (r: T) => void) {
    setBusy(key);
    setError(null);
    setFieldErrors({});
    try {
      const r = await fn();
      after?.(r);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError) {
        setFieldErrors(e.fieldErrors);
        setError(e.message);
      } else setError("Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run("save", () =>
      api(`/api/creatives/${c.id}`, {
        method: "PATCH",
        body: {
          title: form.title,
          headline: form.headline,
          primaryText: form.primaryText,
          description: form.description,
          cta: form.cta,
          destinationUrl: form.destinationUrl || null,
          notes: form.notes || null,
          imagePrompt: CREATIVE_TYPE_INFO[c.creativeType].image && c.creativeType !== "carousel" ? form.imagePrompt || null : undefined,
          cards: c.creativeType === "carousel" ? cards : undefined,
          changeNote: changeNote || undefined,
        },
      }),
    );

  const byRole = new Map<string, Asset[]>();
  for (const a of c.assets) byRole.set(a.role, [...(byRole.get(a.role) ?? []), a]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={STATUS_VARIANT[c.generationStatus as keyof typeof STATUS_VARIANT] ?? "secondary"}>{c.generationStatus === "processing" ? "Generating images…" : c.generationStatus}</Badge>
          <Badge variant={APPROVAL_VARIANT[c.approvalStatus as keyof typeof APPROVAL_VARIANT]}>{APPROVAL_STATUS_LABEL[c.approvalStatus]}</Badge>
          <Badge variant="outline">{CREATIVE_TYPE_INFO[c.creativeType].label}</Badge>
          {c.approver ? <span className="text-xs text-muted-foreground">Approver: {c.approver.name}</span> : null}
        </div>
        {c.generationError ? <Alert variant="error">Generation failed: {c.generationError}</Alert> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}

        {CREATIVE_TYPE_INFO[c.creativeType].image ? (
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Images</CardTitle>
              {editable ? (
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => confirm("Generate new images for this creative? This calls your image provider.") && run("regen", () => api(`/api/creatives/${c.id}/regenerate`, { method: "POST", body: {} }))}>
                  {busy === "regen" ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Regenerate images
                </Button>
              ) : null}
            </CardHeader>
            <CardContent>
              {c.assets.length === 0 ? (
                <p className="text-sm text-muted-foreground">{busyGen ? "Images are being generated…" : "No images."}</p>
              ) : (
                <div className="space-y-4">
                  {[...byRole].map(([role, list]) => (
                    <div key={role}>
                      {byRole.size > 1 ? <p className="mb-1.5 text-xs font-medium">{role.replace("card_", "Card ")}</p> : null}
                      <div className="flex flex-wrap items-end gap-3">
                        {list.map((a) => (
                          <figure key={`${a.role}:${a.sizeKey}`} className="w-48">
                            <a href={`/api/media/${a.mediaId}/file`} target="_blank" rel="noopener noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={`/api/media/${a.mediaId}/file`} alt={`${a.sizeKey} ${a.role}`} className="w-full rounded border bg-muted object-contain" style={{ aspectRatio: `${a.width} / ${a.height}` }} />
                            </a>
                            <figcaption className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                              <span>
                                {a.width}×{a.height}
                              </span>
                              <span className="flex gap-1">
                                <a href={`/api/media/${a.mediaId}/file?download=1`} aria-label={`Download ${a.sizeKey}`} className="rounded p-1 hover:bg-accent">
                                  <Download className="size-3.5" />
                                </a>
                                {editable ? (
                                  <button type="button" onClick={() => setPickFor(a)} aria-label={`Replace ${a.sizeKey} from library`} className="rounded p-1 hover:bg-accent">
                                    <ImagePlus className="size-3.5" />
                                  </button>
                                ) : null}
                              </span>
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Ad copy</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Field label="Creative title" htmlFor="t" error={fieldErrors.title}>
              <Input id="t" value={form.title} disabled={!editable} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </Field>
            <Field label={`Headline (${form.headline.length})`} htmlFor="h" error={fieldErrors.headline} hint="≤ 40 characters display best">
              <Input id="h" value={form.headline} disabled={!editable} onChange={(e) => setForm({ ...form, headline: e.target.value })} maxLength={255} />
            </Field>
            {c.creativeType !== "headline_only" ? (
              <>
                <Field label={`Primary text (${form.primaryText.length})`} htmlFor="p" error={fieldErrors.primaryText} hint="About 125 characters show before “See more”">
                  <Textarea id="p" rows={4} value={form.primaryText} disabled={!editable} onChange={(e) => setForm({ ...form, primaryText: e.target.value })} maxLength={2200} />
                </Field>
                <Field label="Description" htmlFor="d" error={fieldErrors.description}>
                  <Input id="d" value={form.description} disabled={!editable} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={255} />
                </Field>
              </>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Call to action" htmlFor="cta">
                <Select id="cta" value={form.cta} disabled={!editable} onChange={(e) => setForm({ ...form, cta: e.target.value })}>
                  {CTA_TYPES.map((x) => (
                    <option key={x} value={x}>
                      {x.replace(/_/g, " ").toLowerCase()}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Destination URL" htmlFor="u" error={fieldErrors.destinationUrl}>
                <Input id="u" type="url" value={form.destinationUrl} disabled={!editable} onChange={(e) => setForm({ ...form, destinationUrl: e.target.value })} />
              </Field>
            </div>
            {c.creativeType === "carousel" ? (
              <div className="grid gap-2">
                {cards.map((card, i) => (
                  <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-2">
                    <Input aria-label={`Card ${i + 1} headline`} value={card.headline} disabled={!editable} onChange={(e) => setCards(cards.map((x, k) => (k === i ? { ...x, headline: e.target.value } : x)))} />
                    <Input aria-label={`Card ${i + 1} description`} value={card.description} disabled={!editable} onChange={(e) => setCards(cards.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)))} />
                    <Textarea aria-label={`Card ${i + 1} image prompt`} rows={2} className="sm:col-span-2 text-xs" value={card.imagePrompt} disabled={!editable} onChange={(e) => setCards(cards.map((x, k) => (k === i ? { ...x, imagePrompt: e.target.value } : x)))} />
                  </div>
                ))}
              </div>
            ) : CREATIVE_TYPE_INFO[c.creativeType].image ? (
              <Field label="Image prompt" htmlFor="ip" hint="Used the next time images are regenerated">
                <Textarea id="ip" rows={3} className="text-xs" value={form.imagePrompt} disabled={!editable} onChange={(e) => setForm({ ...form, imagePrompt: e.target.value })} />
              </Field>
            ) : null}
            <Field label="Notes" htmlFor="n">
              <Textarea id="n" rows={2} value={form.notes} disabled={!editable} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
            {editable ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Change note" htmlFor="cn" className="min-w-48 flex-1">
                  <Input id="cn" value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder="What changed?" maxLength={300} />
                </Field>
                <Button onClick={save} disabled={!dirty || busy !== null}>
                  {busy === "save" ? <LoaderCircle className="animate-spin" /> : <Save />} Save as new version
                </Button>
              </div>
            ) : null}
            {c.approvalStatus === "approved" && editable ? <p className="text-xs text-amber-700 dark:text-warning">This creative is approved. Saving changes sends it back for approval.</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="size-4" /> Version history
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-2 text-sm">
              {c.versions.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2 rounded border px-3 py-2">
                  <span>
                    <span className="font-medium">v{v.versionNo}</span> · {v.changeNote ?? "—"}
                    <span className="block text-[11px] text-muted-foreground">
                      {v.createdByName ?? "System"} · {formatDateTime(v.createdAt)} · {v.assets.length} file{v.assets.length === 1 ? "" : "s"}
                    </span>
                  </span>
                  {v.versionNo === c.currentVersionNo ? (
                    <Badge>Current</Badge>
                  ) : editable ? (
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run(`restore${v.versionNo}`, () => api(`/api/creatives/${c.id}/restore`, { method: "POST", body: { versionNo: v.versionNo } }))}>
                      Restore
                    </Button>
                  ) : null}
                </li>
              ))}
              {c.versions.length === 0 ? <li className="text-muted-foreground">No versions yet.</li> : null}
            </ol>
          </CardContent>
        </Card>
      </div>

      {/* Right panel */}
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Approval</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              <Badge variant={APPROVAL_VARIANT[c.approvalStatus as keyof typeof APPROVAL_VARIANT]}>{APPROVAL_STATUS_LABEL[c.approvalStatus]}</Badge>
            </p>
            {c.approver ? <p className="text-xs">Assigned to {c.approver.name}</p> : null}
            <a href={`/approvals/${c.id}`} className="inline-block text-xs text-primary hover:underline">
              Open review (decisions, comments, annotations, compare versions) →
            </a>
            {c.permissions.assign && c.generationStatus === "completed" && c.approvalStatus !== "approved" ? (
              <Button size="sm" variant="outline" onClick={() => setSubmitOpen(true)}>
                <Send /> {c.approvalStatus === "pending" ? "Reassign approver" : "Send for approval"}
              </Button>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4" /> Compliance
            </CardTitle>
            {c.permissions.edit && !busyGen ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run("check", () => api<{ compliance: Compliance }>(`/api/creatives/${c.id}/compliance`, { method: "POST" }), (r) => setCompliance(r.compliance))}>
                {busy === "check" ? <LoaderCircle className="animate-spin" /> : null} Run AI check
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {compliance.ai ? (
              <div className="space-y-2">
                <p className="flex flex-wrap items-center gap-2">
                  <Badge variant={RISK[compliance.ai.status]}>{compliance.ai.status.replace("_", " ")}</Badge>
                  <span className="text-[11px] text-muted-foreground">
                    v{compliance.ai.versionNo} · {compliance.ai.model}
                  </span>
                </p>
                {compliance.ai.versionNo !== c.currentVersionNo ? <Alert variant="warning">This check was run on an older version. Run it again.</Alert> : null}
                <p className="text-xs">{compliance.ai.summary}</p>
                {compliance.ai.findings.map((f, i) => (
                  <div key={i} className="rounded border-l-2 border-amber-500 bg-muted/50 px-2 py-1 text-xs">
                    <p className="font-medium">
                      {f.area} · {f.severity}: {f.issue}
                    </p>
                    <p className="text-muted-foreground">→ {f.suggestion}</p>
                  </div>
                ))}
                {compliance.ai.missingDisclaimers.length ? <p className="text-xs text-destructive">Missing disclaimers: {compliance.ai.missingDisclaimers.join("; ")}</p> : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No AI check yet.</p>
            )}
            <p className="text-[11px] text-muted-foreground">{c.complianceDisclaimer}</p>
            {compliance.manual ? (
              <div className="rounded border p-2 text-xs">
                <p>
                  Manual review: <Badge variant={RISK[compliance.manual.status]}>{compliance.manual.status.replace("_", " ")}</Badge> by {compliance.manual.reviewedByName} (v{compliance.manual.versionNo})
                </p>
                <p className="mt-1 text-muted-foreground">{compliance.manual.note}</p>
              </div>
            ) : null}
            {c.permissions.review ? (
              <div className="grid gap-2 border-t pt-3">
                <Select aria-label="Manual review result" value={manual.status} onChange={(e) => setManual({ ...manual, status: e.target.value })}>
                  <option value="pass">Pass</option>
                  <option value="needs_review">Needs review</option>
                  <option value="high_risk">High risk</option>
                </Select>
                <Textarea aria-label="Manual review note" rows={2} placeholder="Review note" value={manual.note} onChange={(e) => setManual({ ...manual, note: e.target.value })} />
                <Button size="sm" variant="outline" disabled={busy !== null || manual.note.trim().length < 3} onClick={() => run("manual", () => api<{ compliance: Compliance }>(`/api/creatives/${c.id}/compliance`, { method: "PUT", body: manual }), (r) => setCompliance(r.compliance))}>
                  Record manual review
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs">
            <p>
              <span className="text-muted-foreground">Company:</span> {c.companyName}
            </p>
            <p>
              <span className="text-muted-foreground">Creative ID:</span> <span className="font-mono">{c.id.slice(0, 8)}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Copy:</span> {c.textProviderKey ?? "—"} <span className="font-mono">{c.textModel}</span>
            </p>
            {c.imageModel ? (
              <p>
                <span className="text-muted-foreground">Images:</span> {c.imageProviderKey} <span className="font-mono">{c.imageModel}</span>
              </p>
            ) : null}
            <p>
              <span className="text-muted-foreground">Generated:</span> {formatDateTime(c.createdAt)}
            </p>
            {c.brand ? (
              <div className="pt-2">
                <p className="text-muted-foreground">Brand</p>
                <div className="mt-1 flex gap-1">
                  {[c.brand.primaryColor, c.brand.secondaryColor, c.brand.accentColor].filter(Boolean).map((col) => (
                    <span key={col} className="size-5 rounded border" style={{ background: col! }} title={col!} />
                  ))}
                </div>
                {c.brand.disclaimers ? <p className="mt-1">Disclaimers: {c.brand.disclaimers}</p> : null}
              </div>
            ) : null}
            {c.permissions.edit && !busyGen ? (
              <Button
                size="sm"
                variant="ghost"
                className="mt-3 text-destructive"
                disabled={busy !== null}
                onClick={() =>
                  confirm("Delete this creative? Its images stay in the media library.") &&
                  run("delete", () => api(`/api/creatives/${c.id}`, { method: "DELETE" }), () => router.push(c.request ? `/creative-studio/requests/${c.request.id}` : "/creative-studio"))
                }
              >
                <Trash /> Delete creative
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Dialog open={submitOpen} onOpenChange={setSubmitOpen}>
        <DialogContent title="Send for approval" description="The approver is notified and the creative is marked pending.">
          <ApproverSelect approvers={approvers} value={approverId} onChange={setApproverId} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubmitOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!approverId || busy !== null} onClick={() => run("submit", () => api(`/api/creatives/${c.id}/submit`, { method: "POST", body: { approverId } }), () => setSubmitOpen(false))}>
              <Send /> Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pickFor ? <MediaPicker companyId={c.companyId} slot={pickFor} onClose={() => setPickFor(null)} onPick={(mediaId) => run("attach", () => api(`/api/creatives/${c.id}/assets`, { method: "POST", body: { mediaId, role: pickFor.role, sizeKey: pickFor.sizeKey } }), () => setPickFor(null))} /> : null}
    </div>
  );
}

function MediaPicker({ companyId, slot, onClose, onPick }: { companyId: string; slot: Asset; onClose: () => void; onPick: (id: string) => void }) {
  const [items, setItems] = React.useState<{ id: string; filename: string; width: number | null; height: number | null }[] | null>(null);
  React.useEffect(() => {
    api<{ items: { id: string; filename: string; width: number | null; height: number | null }[] }>(`/api/media?companyId=${companyId}&kind=image&pageSize=60`).then((r) => setItems(r.items), () => setItems([]));
  }, [companyId]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Replace ${slot.sizeKey} image`} description="Pick an image from this company's media library. Saved as a new version." className="max-w-2xl">
        {items === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No images in this company&apos;s library yet. Upload one in Media Library.</p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {items.map((m) => (
              <button key={m.id} type="button" onClick={() => onPick(m.id)} className="overflow-hidden rounded border text-left hover:ring-1 hover:ring-primary">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/media/${m.id}/file`} alt={m.filename} className="aspect-square w-full bg-muted object-cover" loading="lazy" />
                <p className="truncate px-1 py-0.5 text-[10px]">
                  {m.width}×{m.height}
                  {m.width && m.height && `${m.width}x${m.height}` !== slot.sizeKey ? " ⚠" : ""}
                </p>
              </button>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">⚠ = dimensions differ from the slot ({slot.sizeKey}); Meta may crop it.</p>
      </DialogContent>
    </Dialog>
  );
}
