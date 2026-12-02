"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Download, Film, LoaderCircle, Save, Trash, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { APPROVAL_STATUS_LABEL, APPROVAL_VARIANT } from "@/lib/creative-options";
import { formatDateTime } from "@/lib/utils";

export function MediaUpload({ companies, defaultCompanyId }: { companies: { id: string; name: string }[]; defaultCompanyId: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [companyId, setCompanyId] = React.useState(defaultCompanyId);
  const [tags, setTags] = React.useState("");
  const [files, setFiles] = React.useState<File[]>([]);
  const [progress, setProgress] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);

  async function upload() {
    setErrors([]);
    const errs: string[] = [];
    for (const [i, f] of files.entries()) {
      setProgress(`Uploading ${i + 1} of ${files.length}…`);
      const form = new FormData();
      form.set("file", f);
      form.set("data", JSON.stringify({ companyId, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) }));
      await api("/api/media", { method: "POST", body: form }).catch((e) => errs.push(`${f.name}: ${e instanceof ApiError ? e.message : "failed"}`));
    }
    setProgress(null);
    setErrors(errs);
    router.refresh();
    if (!errs.length) {
      setOpen(false);
      setFiles([]);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Upload /> Upload
      </Button>
      <Dialog open={open} onOpenChange={(o) => !progress && setOpen(o)}>
        <DialogContent title="Upload media" description="PNG, JPEG or WebP up to 15 MB (metadata is stripped), MP4 or WebM up to 100 MB.">
          <Field label="Company" htmlFor="mc">
            <Select id="mc" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Files" htmlFor="mf">
            <Input id="mf" type="file" multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
          </Field>
          <Field label="Tags (comma separated)" htmlFor="mt">
            <Input id="mt" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. summer, caregivers" />
          </Field>
          {errors.length ? (
            <Alert variant="error">
              {errors.map((e) => (
                <p key={e}>{e}</p>
              ))}
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={!!progress}>
              Cancel
            </Button>
            <Button onClick={upload} disabled={!files.length || !!progress}>
              {progress ? <LoaderCircle className="animate-spin" /> : <Upload />} {progress ?? `Upload ${files.length || ""}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface Tile {
  id: string;
  filename: string;
  title: string | null;
  kind: string;
  source: string;
  width: number | null;
  height: number | null;
  companyName: string;
  versionNo: number;
  tags: string[];
}

interface Detail extends Tile {
  notes: string | null;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  uploadedByName: string | null;
  versions: { id: string; versionNo: number; filename: string; sizeBytes: number; createdAt: string }[];
  usedBy: { id: string; title: string; approvalStatus: string }[];
}

export function MediaTile({ m, canManage }: { m: Tile; canManage: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="group overflow-hidden rounded-lg border bg-card text-left hover:ring-1 hover:ring-primary">
        <div className="flex aspect-square items-center justify-center bg-muted">
          {m.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/media/${m.id}/file`} alt={m.title ?? m.filename} className="size-full object-contain" loading="lazy" />
          ) : (
            <Film className="size-8 text-muted-foreground" />
          )}
        </div>
        <div className="space-y-0.5 p-2">
          <p className="truncate text-xs font-medium">{m.title ?? m.filename}</p>
          <p className="truncate text-[10px] text-muted-foreground">
            {m.companyName}
            {m.width ? ` · ${m.width}×${m.height}` : ""}
          </p>
          <div className="flex flex-wrap gap-1">
            <Badge variant={m.source === "ai_generated" ? "default" : "outline"}>{m.source === "ai_generated" ? "AI" : "Uploaded"}</Badge>
            {m.versionNo > 1 ? <Badge variant="outline">v{m.versionNo}</Badge> : null}
          </div>
        </div>
      </button>
      {open ? <MediaDetail id={m.id} canManage={canManage} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function MediaDetail({ id, canManage, onClose }: { id: string; canManage: boolean; onClose: () => void }) {
  const router = useRouter();
  const [d, setD] = React.useState<Detail | null>(null);
  const [form, setForm] = React.useState({ filename: "", title: "", notes: "", tags: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(
    (mediaId: string) =>
      api<Detail>(`/api/media/${mediaId}`).then((r) => {
        setD(r);
        setForm({ filename: r.filename, title: r.title ?? "", notes: r.notes ?? "", tags: r.tags.join(", ") });
      }, (e) => setError(e instanceof ApiError ? e.message : "Failed to load")),
    [],
  );
  React.useEffect(() => {
    void load(id);
  }, [id, load]);

  async function act(fn: () => Promise<unknown>, close = false) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
      if (close) onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={d?.title ?? d?.filename ?? "Media"} description={d ? `${d.companyName} · ${d.mimeType} · ${(d.sizeBytes / 1024).toFixed(0)} KB` : undefined} className="max-w-3xl">
        {!d ? (
          error ? <Alert variant="error">{error}</Alert> : <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-[1fr_280px]">
            <div className="flex flex-col gap-2">
              {d.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/media/${d.id}/file`} alt={d.filename} className="max-h-[55vh] w-full rounded border bg-muted object-contain" />
              ) : (
                <video src={`/api/media/${d.id}/file`} controls className="max-h-[55vh] w-full rounded border bg-black" />
              )}
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm">
                  <a href={`/api/media/${d.id}/file?download=1`}>
                    <Download /> Download
                  </a>
                </Button>
                {canManage ? (
                  <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs hover:bg-accent">
                    <Upload className="size-4" /> Upload new version
                    <input
                      type="file"
                      className="sr-only"
                      accept={d.kind === "image" ? "image/png,image/jpeg,image/webp" : "video/mp4,video/webm"}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const form = new FormData();
                        form.set("file", f);
                        void act(async () => {
                          const n = await api<{ id: string }>(`/api/media/${d.id}/versions`, { method: "POST", body: form });
                          await load(n.id);
                        });
                      }}
                    />
                  </label>
                ) : null}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {d.source === "ai_generated" ? "AI generated" : `Uploaded by ${d.uploadedByName ?? "—"}`} · {formatDateTime(d.createdAt)}
                {d.width ? ` · ${d.width}×${d.height}` : ""}
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <Field label="Filename" htmlFor="fn">
                <Input id="fn" value={form.filename} disabled={!canManage} onChange={(e) => setForm({ ...form, filename: e.target.value })} />
              </Field>
              <Field label="Title" htmlFor="ft">
                <Input id="ft" value={form.title} disabled={!canManage} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </Field>
              <Field label="Tags" htmlFor="tg" hint="Comma separated">
                <Input id="tg" value={form.tags} disabled={!canManage} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
              </Field>
              <Field label="Notes" htmlFor="nt">
                <Textarea id="nt" rows={2} value={form.notes} disabled={!canManage} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
              {d.versions.length > 1 ? (
                <div className="text-xs">
                  <p className="font-medium">Versions</p>
                  <ul className="mt-1 space-y-0.5">
                    {d.versions.map((v) => (
                      <li key={v.id}>
                        <button type="button" className={v.id === d.id ? "font-medium" : "text-primary hover:underline"} onClick={() => void load(v.id)}>
                          v{v.versionNo} · {v.filename}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {d.usedBy.length ? (
                <div className="text-xs">
                  <p className="font-medium">Used by</p>
                  <ul className="mt-1 space-y-1">
                    {d.usedBy.map((u) => (
                      <li key={u.id} className="flex items-center gap-1">
                        <Link href={`/creative-studio/creatives/${u.id}`} className="truncate text-primary hover:underline">
                          {u.title}
                        </Link>
                        <Badge variant={APPROVAL_VARIANT[u.approvalStatus as keyof typeof APPROVAL_VARIANT]}>{APPROVAL_STATUS_LABEL[u.approvalStatus]}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {error ? <Alert variant="error">{error}</Alert> : null}
            </div>
          </div>
        )}
        {d && canManage ? (
          <DialogFooter>
            <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => confirm(`Delete ${d.filename}?`) && act(() => api(`/api/media/${d.id}`, { method: "DELETE" }), true)}>
              <Trash /> Delete
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await api(`/api/media/${d.id}`, { method: "PATCH", body: { filename: form.filename, title: form.title || null, notes: form.notes || null, tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean) } });
                  await load(d.id);
                })
              }
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <Save />} Save
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
