"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, Columns2, LoaderCircle, MessageSquare, PencilLine, RotateCcw, Send, Square, Trash, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { APPROVAL_STATUS_LABEL, APPROVAL_VARIANT, CREATIVE_TYPE_INFO } from "@/lib/creative-options";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { useApprovers, type Approver } from "@/components/creatives/request-actions";
import type { CreativeView } from "@/components/creatives/creative-editor";
import { CreateAdButton } from "@/components/publishing/create-ad-button";

interface Ann {
  mediaId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Comment {
  id: string;
  versionNo: number;
  authorId: string | null;
  authorName: string | null;
  body: string;
  annotation: Ann | null;
  parentId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
interface ApprovalState {
  approvalStatus: string;
  currentVersionNo: number;
  approvedVersionNo: number | null;
  approvedAt: string | null;
  submittedAt: string | null;
  assignments: { id: string; assigneeId: string; name: string; email: string; status: string; message: string | null; dueAt: string | null; assignedAt: string; decidedAt: string | null; overdue?: boolean }[];
  history: { id: string; versionNo: number; event: string; actorName: string | null; feedback: string | null; createdAt: string }[];
  comments: Comment[];
  can: { approve: boolean; reject: boolean; assign: boolean; comment: boolean; replace: boolean; edit: boolean };
}

const EVENT: Record<string, string> = {
  submitted: "Submitted for approval",
  approved: "Approved",
  rejected: "Rejected",
  revision_requested: "Revision requested",
  revision_uploaded: "Revision uploaded",
  reapproval_required: "Changed after approval — needs re-approval",
  assignment_removed: "Reviewer removed",
};

export function ReviewView({ creative: c, approval: a, userId, canCreateAds = false }: { creative: CreativeView; approval: ApprovalState; userId: string; canCreateAds?: boolean }) {
  const router = useRouter();
  const [versionNo, setVersionNo] = React.useState(c.currentVersionNo);
  const version = c.versions.find((v) => v.versionNo === versionNo);
  const isCurrent = versionNo === c.currentVersionNo;
  const assets = isCurrent ? c.assets : (version?.assets ?? []).map((x) => ({ ...x, width: Number(x.sizeKey.split("x")[0]), height: Number(x.sizeKey.split("x")[1]) }));
  const [slot, setSlot] = React.useState(0);
  const asset = assets[Math.min(slot, Math.max(0, assets.length - 1))];
  const content = isCurrent ? c : { ...c, ...(version?.content ?? {}) };

  const [draft, setDraft] = React.useState<Ann | null>(null);
  const [annotating, setAnnotating] = React.useState(false);
  const [highlight, setHighlight] = React.useState<string | null>(null);
  const [body, setBody] = React.useState("");
  const [replyTo, setReplyTo] = React.useState<string | null>(null);
  const [showResolved, setShowResolved] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [decision, setDecision] = React.useState<null | "approved" | "rejected" | "revision_requested">(null);
  const [feedback, setFeedback] = React.useState("");
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [replaceOpen, setReplaceOpen] = React.useState(false);
  const [compareOpen, setCompareOpen] = React.useState(false);

  async function run(key: string, fn: () => Promise<unknown>, after?: () => void) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      after?.();
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fieldErrors)[0] ?? e.message) : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const pending = a.approvalStatus === "pending";
  const myAssignment = a.assignments.find((x) => x.assigneeId === userId && x.status === "pending");
  const visibleComments = a.comments.filter((x) => showResolved || !x.resolvedAt);
  const roots = visibleComments.filter((x) => !x.parentId);
  const annotations = a.comments.filter((x) => x.annotation && x.annotation.mediaId === asset?.mediaId && x.versionNo === versionNo && (!x.resolvedAt || showResolved));
  const annIndex = new Map(a.comments.filter((x) => x.annotation).map((x, i) => [x.id, i + 1]));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={APPROVAL_VARIANT[a.approvalStatus as keyof typeof APPROVAL_VARIANT]}>{APPROVAL_STATUS_LABEL[a.approvalStatus]}</Badge>
          {a.approvedVersionNo ? <Badge variant="outline">v{a.approvedVersionNo} approved {a.approvedAt ? timeAgo(a.approvedAt) : ""}</Badge> : null}
          {myAssignment ? <Badge variant="warning">Waiting for your review</Badge> : null}
          <Select aria-label="Version" className="ml-auto h-8 w-auto text-xs" value={versionNo} onChange={(e) => (setVersionNo(Number(e.target.value)), setSlot(0), setDraft(null))}>
            {c.versions.map((v) => (
              <option key={v.versionNo} value={v.versionNo}>
                v{v.versionNo}
                {v.versionNo === c.currentVersionNo ? " (current)" : ""}
                {v.versionNo === a.approvedVersionNo ? " ✓ approved" : ""}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="outline" onClick={() => setCompareOpen(true)} disabled={c.versions.length < 2}>
            <Columns2 /> Compare
          </Button>
        </div>
        {!isCurrent ? <Alert variant="info">You&apos;re viewing an earlier version (v{versionNo}). Decisions always apply to the current version (v{c.currentVersionNo}).</Alert> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}

        {CREATIVE_TYPE_INFO[c.creativeType].image ? (
          <Card>
            <CardContent className="pt-5">
              {assets.length > 1 ? (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {assets.map((x, i) => (
                    <button key={`${x.role}:${x.sizeKey}`} type="button" onClick={() => (setSlot(i), setDraft(null))} className={cn("rounded-md border px-2 py-1 text-xs", i === slot ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent")}>
                      {x.role === "primary" ? "" : `${x.role.replace("card_", "Card ")} · `}
                      {x.sizeKey}
                    </button>
                  ))}
                </div>
              ) : null}
              {asset ? (
                <AnnotatedImage
                  src={`/api/media/${asset.mediaId}/file`}
                  ratio={`${asset.width} / ${asset.height}`}
                  annotating={annotating}
                  annotations={annotations.map((x) => ({ id: x.id, n: annIndex.get(x.id)!, rect: x.annotation!, resolved: Boolean(x.resolvedAt) }))}
                  highlight={highlight}
                  draft={draft}
                  onDraw={(r) => {
                    setDraft({ mediaId: asset.mediaId, ...r });
                    setAnnotating(false);
                  }}
                />
              ) : (
                <p className="text-sm text-muted-foreground">No images in this version.</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {a.can.comment && asset && isCurrent ? (
                  <Button size="sm" variant={annotating ? "default" : "outline"} onClick={() => (setAnnotating(!annotating), setDraft(null))}>
                    <Square /> {annotating ? "Drag on the image…" : "Annotate"}
                  </Button>
                ) : null}
                {a.can.replace && asset && isCurrent ? (
                  <Button size="sm" variant="outline" onClick={() => setReplaceOpen(true)}>
                    <Upload /> Upload replacement
                  </Button>
                ) : null}
                {asset ? (
                  <a href={`/api/media/${asset.mediaId}/file?download=1`} className="inline-flex h-8 items-center rounded-md px-3 text-xs hover:bg-accent">
                    Download
                  </a>
                ) : null}
              </div>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Ad content {isCurrent ? "" : `(v${versionNo})`}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[140px_1fr]">
              <Row k="Company" v={c.companyName} />
              <Row k="Format" v={CREATIVE_TYPE_INFO[c.creativeType].label} />
              <Row k="Dimensions" v={[...new Set(assets.map((x) => x.sizeKey))].join(", ") || "—"} />
              <Row k="Headline" v={content.headline} />
              <Row k="Primary text" v={content.primaryText} pre />
              <Row k="Description" v={content.description} />
              <Row k="CTA" v={content.cta.replace(/_/g, " ").toLowerCase()} />
              <Row k="Destination URL" v={content.destinationUrl ?? "—"} />
              {content.cards?.length ? <Row k="Cards" v={content.cards.map((x, i) => `${i + 1}. ${x.headline} — ${x.description}`).join("\n")} pre /> : null}
              <Row k="AI generated" v={[c.textModel && `Copy: ${c.textProviderKey} ${c.textModel}`, c.imageModel && `Images: ${c.imageProviderKey} ${c.imageModel}`].filter(Boolean).join(" · ") || "No"} />
              {content.imagePrompt ? <Row k="Image prompt" v={content.imagePrompt} pre /> : null}
              {content.notes ? <Row k="Notes" v={content.notes} pre /> : null}
            </dl>
            {c.compliance.ai || c.compliance.manual ? (
              <div className="mt-4 rounded-md border p-3 text-xs">
                {c.compliance.ai ? (
                  <p>
                    AI compliance (v{c.compliance.ai.versionNo}): <Badge variant={c.compliance.ai.status === "pass" ? "success" : c.compliance.ai.status === "high_risk" ? "destructive" : "warning"}>{c.compliance.ai.status.replace("_", " ")}</Badge> — {c.compliance.ai.summary}
                  </p>
                ) : null}
                {c.compliance.manual ? (
                  <p className="mt-1">
                    Manual review (v{c.compliance.manual.versionNo}) by {c.compliance.manual.reviewedByName}: {c.compliance.manual.status.replace("_", " ")} — {c.compliance.manual.note}
                  </p>
                ) : null}
                <p className="mt-1 text-muted-foreground">{c.complianceDisclaimer}</p>
              </div>
            ) : null}
            <Link href={`/creative-studio/creatives/${c.id}`} className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <PencilLine className="size-3.5" /> Open in Creative Studio {a.can.edit ? "(edit)" : ""}
            </Link>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Decision</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {pending ? (
              <>
                <p className="text-xs text-muted-foreground">Reviewing version {c.currentVersionNo}. Rejections and revision requests need feedback.</p>
                <div className="grid gap-2">
                  {a.can.approve ? (
                    <Button onClick={() => (setDecision("approved"), setFeedback(""))} disabled={busy !== null}>
                      <CircleCheck /> Approve
                    </Button>
                  ) : null}
                  {a.can.reject ? (
                    <>
                      <Button variant="outline" onClick={() => (setDecision("revision_requested"), setFeedback(""))} disabled={busy !== null}>
                        <RotateCcw /> Request revision
                      </Button>
                      <Button variant="outline" className="text-destructive" onClick={() => (setDecision("rejected"), setFeedback(""))} disabled={busy !== null}>
                        <X /> Reject
                      </Button>
                    </>
                  ) : null}
                  {!a.can.approve && !a.can.reject ? <p className="text-xs text-muted-foreground">You can view and comment, but you don&apos;t have permission to decide for this company.</p> : null}
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {a.approvalStatus === "approved"
                  ? "Approved — eligible for ad creation. Any change requires approval again."
                  : a.approvalStatus === "draft"
                    ? "Not submitted for approval yet."
                    : a.approvalStatus === "rejected"
                      ? "Rejected. Edit and resubmit to start a new round."
                      : "Waiting for a new version from the creative team."}
              </p>
            )}
            {a.approvalStatus === "approved" && a.approvedVersionNo === c.currentVersionNo && canCreateAds && CREATIVE_TYPE_INFO[c.creativeType].image ? <CreateAdButton creativeId={c.id} label="Create Meta ad" /> : null}
            {a.can.assign && a.approvalStatus !== "approved" ? (
              <Button size="sm" variant="ghost" onClick={() => setAssignOpen(true)}>
                <Send /> {a.approvalStatus === "pending" ? "Add reviewers" : "Submit for approval"}
              </Button>
            ) : null}
            <div className="border-t pt-3">
              <p className="mb-1.5 text-xs font-medium">Reviewers</p>
              {a.assignments.length === 0 ? <p className="text-xs text-muted-foreground">None assigned.</p> : null}
              <ul className="space-y-1.5">
                {a.assignments.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 text-xs">
                    <span>
                      {x.name}
                      <span className="block text-[11px] text-muted-foreground">
                        assigned {formatDateTime(x.assignedAt)}
                        {x.dueAt ? ` · due ${formatDateTime(x.dueAt)}` : ""}
                        {x.overdue ? <span className="ml-1 font-medium text-destructive">· overdue</span> : null}
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Badge variant={x.status === "approved" ? "success" : x.status === "pending" ? "warning" : x.status === "closed" ? "outline" : "destructive"}>{x.status.replace("_", " ")}</Badge>
                      {a.can.assign && pending ? (
                        <button type="button" aria-label={`Remove ${x.name}`} className="rounded p-0.5 hover:bg-accent" onClick={() => run(`rm${x.id}`, () => api(`/api/approvals/${c.id}/assignments/${x.assigneeId}`, { method: "DELETE" }))}>
                          <X className="size-3.5" />
                        </button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="size-4" /> Comments
            </CardTitle>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Checkbox checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
            </label>
          </CardHeader>
          <CardContent className="space-y-3">
            {roots.length === 0 ? <p className="text-xs text-muted-foreground">No comments yet.</p> : null}
            <ul className="space-y-3">
              {roots.map((root) => (
                <li key={root.id} className={cn("rounded-md border p-2 text-sm", root.resolvedAt && "opacity-60", highlight === root.id && "ring-1 ring-primary")} onMouseEnter={() => setHighlight(root.id)} onMouseLeave={() => setHighlight(null)}>
                  <CommentBody c={root} n={annIndex.get(root.id)} userId={userId} canComment={a.can.comment} onReply={() => setReplyTo(root.id)} onResolve={(r) => run(`res${root.id}`, () => api(`/api/approvals/${c.id}/comments/${root.id}`, { method: "PATCH", body: { resolved: r } }))} onDelete={() => confirm("Delete this comment?") && run(`del${root.id}`, () => api(`/api/approvals/${c.id}/comments/${root.id}`, { method: "DELETE" }))} onJump={() => {
                    if (!root.annotation) return;
                    setVersionNo(root.versionNo);
                    const idx = (root.versionNo === c.currentVersionNo ? c.assets : (c.versions.find((v) => v.versionNo === root.versionNo)?.assets ?? [])).findIndex((x) => x.mediaId === root.annotation!.mediaId);
                    if (idx >= 0) setSlot(idx);
                  }} />
                  {visibleComments
                    .filter((x) => x.parentId === root.id)
                    .map((r) => (
                      <div key={r.id} className="mt-2 border-l-2 pl-2">
                        <CommentBody c={r} userId={userId} canComment={false} onDelete={() => confirm("Delete this reply?") && run(`del${r.id}`, () => api(`/api/approvals/${c.id}/comments/${r.id}`, { method: "DELETE" }))} />
                      </div>
                    ))}
                </li>
              ))}
            </ul>
            {a.can.comment ? (
              <div className="space-y-2 border-t pt-3">
                {replyTo ? (
                  <p className="flex items-center justify-between text-xs text-muted-foreground">
                    Replying to {a.comments.find((x) => x.id === replyTo)?.authorName}
                    <button type="button" onClick={() => setReplyTo(null)} className="underline">
                      cancel
                    </button>
                  </p>
                ) : null}
                {draft ? (
                  <p className="flex items-center justify-between text-xs text-primary">
                    Comment will be pinned to the marked area
                    <button type="button" onClick={() => setDraft(null)} className="underline">
                      remove
                    </button>
                  </p>
                ) : null}
                <Textarea aria-label="Comment" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={draft ? "What should change in the marked area?" : "Add a comment"} />
                <Button
                  size="sm"
                  disabled={!body.trim() || busy !== null}
                  onClick={() =>
                    run(
                      "comment",
                      () => api(`/api/approvals/${c.id}/comments`, { method: "POST", body: { body, versionNo: draft ? c.currentVersionNo : versionNo, parentId: replyTo ?? undefined, annotation: draft ?? undefined } }),
                      () => (setBody(""), setDraft(null), setReplyTo(null)),
                    )
                  }
                >
                  {busy === "comment" ? <LoaderCircle className="animate-spin" /> : <MessageSquare />} Post
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-2 text-xs">
              {a.history.map((h) => (
                <li key={h.id} className="border-l-2 pl-2">
                  <p>
                    <span className="font-medium">{EVENT[h.event] ?? h.event}</span> · v{h.versionNo}
                  </p>
                  <p className="text-muted-foreground">
                    {h.actorName} · {formatDateTime(h.createdAt)}
                  </p>
                  {h.feedback ? <p className="mt-0.5 whitespace-pre-line rounded bg-muted/60 px-1.5 py-1">“{h.feedback}”</p> : null}
                </li>
              ))}
              {a.history.length === 0 ? <li className="text-muted-foreground">No approval activity yet.</li> : null}
            </ol>
          </CardContent>
        </Card>
      </div>

      <Dialog open={decision !== null} onOpenChange={(o) => !o && busy === null && setDecision(null)}>
        {decision ? (
          <DialogContent title={decision === "approved" ? `Approve version ${c.currentVersionNo}?` : decision === "rejected" ? "Reject creative" : "Request a revision"} description={decision === "approved" ? "Approved creatives become eligible for ad creation. Nothing is published automatically." : "The creative team is notified with your feedback."}>
            <Field label={decision === "approved" ? "Comment (optional)" : "Feedback (required)"} htmlFor="fb">
              <Textarea id="fb" rows={4} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            </Field>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setDecision(null)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button
                variant={decision === "rejected" ? "destructive" : "default"}
                disabled={busy !== null || (decision !== "approved" && feedback.trim().length < 3)}
                onClick={() =>
                  run(
                    "decide",
                    () => api(`/api/approvals/${c.id}/${decision === "approved" ? "approve" : decision === "rejected" ? "reject" : "request-revision"}`, { method: "POST", body: { versionNo: c.currentVersionNo, feedback: feedback.trim() || undefined } }),
                    () => setDecision(null),
                  )
                }
              >
                {busy === "decide" ? <LoaderCircle className="animate-spin" /> : null}
                {decision === "approved" ? "Approve" : decision === "rejected" ? "Reject" : "Request revision"}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>

      {assignOpen ? <AssignDialog id={c.id} companyId={c.companyId} existing={a.assignments.filter((x) => x.status === "pending").map((x) => x.assigneeId)} onClose={() => setAssignOpen(false)} onDone={() => (setAssignOpen(false), router.refresh())} /> : null}
      {replaceOpen && asset ? <ReplaceDialog id={c.id} slot={asset} onClose={() => setReplaceOpen(false)} onDone={() => (setReplaceOpen(false), router.refresh())} /> : null}
      {compareOpen ? <CompareDialog c={c} onClose={() => setCompareOpen(false)} approvedVersionNo={a.approvedVersionNo} /> : null}
    </div>
  );
}

function Row({ k, v, pre }: { k: string; v: string; pre?: boolean }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className={cn("min-w-0 break-words", pre && "whitespace-pre-line")}>{v || "—"}</dd>
    </>
  );
}

function CommentBody({ c, n, userId, canComment, onReply, onResolve, onDelete, onJump }: { c: Comment; n?: number; userId: string; canComment: boolean; onReply?: () => void; onResolve?: (r: boolean) => void; onDelete: () => void; onJump?: () => void }) {
  return (
    <div>
      <p className="flex flex-wrap items-center gap-1.5 text-xs">
        {n && c.annotation ? (
          <button type="button" onClick={onJump} className="flex size-5 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white" title="Show marked area">
            {n}
          </button>
        ) : null}
        <span className="font-medium">{c.authorName}</span>
        <span className="text-muted-foreground">
          v{c.versionNo} · {timeAgo(c.createdAt)}
        </span>
        {c.resolvedAt ? <Badge variant="success">resolved</Badge> : null}
      </p>
      <p className="mt-1 whitespace-pre-line text-sm">{c.body}</p>
      <div className="mt-1 flex gap-2 text-[11px] text-muted-foreground">
        {canComment && onReply ? (
          <button type="button" className="hover:underline" onClick={onReply}>
            Reply
          </button>
        ) : null}
        {canComment && onResolve ? (
          <button type="button" className="hover:underline" onClick={() => onResolve(!c.resolvedAt)}>
            {c.resolvedAt ? "Reopen" : "Resolve"}
          </button>
        ) : null}
        {c.authorId === userId ? (
          <button type="button" className="hover:underline" onClick={onDelete} aria-label="Delete comment">
            <Trash className="inline size-3" /> Delete
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Image with numbered annotation rectangles; in annotate mode, drag to draw a new rectangle. */
function AnnotatedImage({
  src,
  ratio,
  annotating,
  annotations,
  highlight,
  draft,
  onDraw,
}: {
  src: string;
  ratio: string;
  annotating: boolean;
  annotations: { id: string; n: number; rect: Ann; resolved: boolean }[];
  highlight: string | null;
  draft: Ann | null;
  onDraw: (r: { x: number; y: number; w: number; h: number }) => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [start, setStart] = React.useState<{ x: number; y: number } | null>(null);
  const [cur, setCur] = React.useState<{ x: number; y: number } | null>(null);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const live = start && cur ? { x: Math.min(start.x, cur.x), y: Math.min(start.y, cur.y), w: Math.abs(cur.x - start.x), h: Math.abs(cur.y - start.y) } : null;
  const box = (r: { x: number; y: number; w: number; h: number }) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
  return (
    <div className="flex justify-center">
      <div
        ref={ref}
        className={cn("relative w-full max-w-xl touch-none select-none overflow-hidden rounded border bg-muted", annotating && "cursor-crosshair")}
        style={{ aspectRatio: ratio }}
        onPointerDown={(e) => {
          if (!annotating) return;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          setStart(pos(e));
          setCur(pos(e));
        }}
        onPointerMove={(e) => start && setCur(pos(e))}
        onPointerUp={() => {
          if (live && live.w > 0.01 && live.h > 0.01) onDraw({ x: Number(live.x.toFixed(4)), y: Number(live.y.toFixed(4)), w: Number(Math.min(live.w, 1 - live.x).toFixed(4)), h: Number(Math.min(live.h, 1 - live.y).toFixed(4)) });
          setStart(null);
          setCur(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="Creative preview" className="pointer-events-none size-full object-contain" draggable={false} />
        {annotations.map((x) => (
          <div key={x.id} className={cn("pointer-events-none absolute border-2", highlight === x.id ? "border-primary bg-primary/10" : x.resolved ? "border-emerald-500/60" : "border-amber-500")} style={box(x.rect)}>
            <span className="absolute -left-2 -top-2 flex size-5 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white">{x.n}</span>
          </div>
        ))}
        {draft ? <div className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary/10" style={box(draft)} /> : null}
        {live ? <div className="pointer-events-none absolute border-2 border-dashed border-primary" style={box(live)} /> : null}
      </div>
    </div>
  );
}

function AssignDialog({ id, companyId, existing, onClose, onDone }: { id: string; companyId: string; existing: string[]; onClose: () => void; onDone: () => void }) {
  const approvers = useApprovers(companyId, true);
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [message, setMessage] = React.useState("");
  const [due, setDue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const list = (approvers ?? []).filter((x: Approver) => !existing.includes(x.id));
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/approvals/${id}/assign`, { method: "POST", body: { approverIds: chosen, message: message || undefined, dueAt: due ? new Date(due).toISOString() : undefined } });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Send for approval" description="Chosen reviewers are notified. Any one of them (or another authorised approver) can decide.">
        {approvers === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : list.length === 0 ? (
          <Alert variant="warning">No (other) eligible approvers for this company. Give a team member the Approver role and assign them to the company.</Alert>
        ) : (
          <ul className="max-h-60 space-y-1.5 overflow-y-auto">
            {list.map((x) => (
              <li key={x.id}>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={chosen.includes(x.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, x.id] : chosen.filter((y) => y !== x.id))} />
                  {x.name} <span className="text-xs text-muted-foreground">{x.email}</span>
                  {x.isApprover ? <Badge variant="outline">company approver</Badge> : null}
                </label>
              </li>
            ))}
          </ul>
        )}
        <Field label="Message (optional)" htmlFor="am">
          <Textarea id="am" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
        </Field>
        <Field label="Due (optional)" htmlFor="ad">
          <Input id="ad" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !chosen.length}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Send />} Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReplaceDialog({ id, slot, onClose, onDone }: { id: string; slot: { role: string; sizeKey: string }; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const [fit, setFit] = React.useState(true);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit() {
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("file", file);
    form.set("data", JSON.stringify({ role: slot.role, sizeKey: slot.sizeKey, fit, note: note || undefined }));
    try {
      await api(`/api/approvals/${id}/replacement`, { method: "POST", body: form });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Replace ${slot.sizeKey} image`} description="Saved as a new version (and to the media library). A creative waiting for a revision goes back to pending.">
        <Field label="Image (PNG, JPEG or WebP, ≤ 15 MB)" htmlFor="rf">
          <Input id="rf" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={fit} onChange={(e) => setFit(e.target.checked)} /> Crop/resize to exactly {slot.sizeKey}
        </label>
        <Field label="Change note (optional)" htmlFor="rn">
          <Input id="rn" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !file}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Upload />} Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FIELDS = [
  ["title", "Title"],
  ["headline", "Headline"],
  ["primaryText", "Primary text"],
  ["description", "Description"],
  ["cta", "CTA"],
  ["destinationUrl", "Destination URL"],
  ["imagePrompt", "Image prompt"],
  ["notes", "Notes"],
] as const;

function CompareDialog({ c, onClose, approvedVersionNo }: { c: CreativeView; onClose: () => void; approvedVersionNo: number | null }) {
  const nos = c.versions.map((v) => v.versionNo);
  const [left, setLeft] = React.useState(approvedVersionNo && approvedVersionNo !== c.currentVersionNo ? approvedVersionNo : (nos[1] ?? nos[0]!));
  const [right, setRight] = React.useState(c.currentVersionNo);
  const L = c.versions.find((v) => v.versionNo === left);
  const R = c.versions.find((v) => v.versionNo === right);
  const val = (v: typeof L, k: (typeof FIELDS)[number][0]) => String((v?.content as unknown as Record<string, unknown> | undefined)?.[k] ?? "");
  const cards = (v: typeof L) => ((v?.content as unknown as { cards?: { headline: string; description: string }[] | null })?.cards ?? []).map((x, i) => `${i + 1}. ${x.headline} — ${x.description}`).join("\n");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Compare versions" description="Changed fields are highlighted." className="max-w-5xl">
        <div className="grid grid-cols-2 gap-3">
          {[
            [left, setLeft],
            [right, setRight],
          ].map(([v, set], i) => (
            <Select key={i} aria-label={i ? "Right version" : "Left version"} value={v as number} onChange={(e) => (set as (n: number) => void)(Number(e.target.value))}>
              {nos.map((n) => (
                <option key={n} value={n}>
                  v{n}
                  {n === c.currentVersionNo ? " (current)" : ""}
                  {n === approvedVersionNo ? " ✓ approved" : ""}
                </option>
              ))}
            </Select>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[L, R].map((v, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              {(v?.assets ?? []).map((x) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={`${x.mediaId}:${x.sizeKey}`} src={`/api/media/${x.mediaId}/file`} alt={x.sizeKey} title={`${x.role} ${x.sizeKey}`} className={cn("h-28 rounded border bg-muted object-contain", !(i ? L : R)?.assets.some((y) => y.mediaId === x.mediaId) && "ring-2 ring-amber-500")} />
              ))}
              <p className="w-full text-[11px] text-muted-foreground">
                {v?.changeNote} · {v?.createdByName ?? "System"} · {v ? formatDateTime(v.createdAt) : ""}
              </p>
            </div>
          ))}
        </div>
        <table className="w-full text-sm">
          <tbody>
            {[...FIELDS.map(([k, label]) => [label, val(L, k), val(R, k)] as const), ["Cards", cards(L), cards(R)] as const]
              .filter(([, a, b]) => a || b)
              .map(([label, a, b]) => (
                <tr key={label} className={cn("border-b align-top", a !== b && "bg-amber-500/10")}>
                  <th className="w-28 py-1.5 pr-2 text-left text-xs font-medium text-muted-foreground">
                    {label}
                    {a !== b ? <span className="ml-1 text-amber-700 dark:text-warning">●</span> : null}
                  </th>
                  <td className="whitespace-pre-line break-words py-1.5 pr-2">{a || "—"}</td>
                  <td className="whitespace-pre-line break-words py-1.5">{b || "—"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}
