"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, LoaderCircle, MailCheck, MailX, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Checkbox, Field, Input } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

export type InviteResult = { inviteUrl: string; expiresAt: string; emailQueued?: boolean; emailEnabled?: boolean; emailTo?: string | null };

export function InviteLinkBox({ invite }: { invite: InviteResult }) {
  const [copied, setCopied] = React.useState(false);
  const url = invite.inviteUrl;
  const expires = new Date(invite.expiresAt).toLocaleDateString("en-US", { dateStyle: "medium" });
  return (
    <div className="flex flex-col gap-2">
      {invite.emailQueued ? (
        <Alert variant="success">
          <span className="flex items-start gap-2">
            <MailCheck className="mt-0.5 size-4 shrink-0" />
            <span>
              Invitation email sent to <strong>{invite.emailTo}</strong>. The link expires {expires}. The link below is a backup — share it only if
              the email doesn&apos;t arrive (check spam first).
            </span>
          </span>
        </Alert>
      ) : (
        <Alert variant="warning">
          <span className="flex items-start gap-2">
            <MailX className="mt-0.5 size-4 shrink-0" />
            <span>
              Invitation created, but <strong>no email was sent</strong>
              {invite.emailEnabled === false ? " — no email delivery is set up yet (Settings → Email delivery)" : ""}. Share this one-time link securely
              with the member. It expires {expires} and is shown only once.
            </span>
          </span>
        </Alert>
      )}
      <div className="flex gap-2">
        <Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" className="font-mono text-xs" />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Copy link"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          <Copy />
        </Button>
      </div>
      {copied ? <p className="text-xs text-success">Copied</p> : null}
    </div>
  );
}

export function InviteDialog({ roles, companies }: { roles: { id: string; name: string; description: string | null }[]; companies: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [result, setResult] = React.useState<InviteResult | null>(null);
  const [roleIds, setRoleIds] = React.useState<string[]>([]);
  const [selected, setSelected] = React.useState<Record<string, { approver: boolean }>>({});

  function reset() {
    setError(null);
    setErrors({});
    setResult(null);
    setRoleIds([]);
    setSelected({});
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setErrors({});
    const fd = new FormData(e.currentTarget);
    try {
      const res = await api<InviteResult>("/api/members", {
        method: "POST",
        body: {
          email: fd.get("email"),
          name: fd.get("name"),
          roleIds,
          companies: Object.entries(selected).map(([companyId, v]) => ({ companyId, isApprover: v.approver })),
        },
      });
      setResult(res);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrors(err.fieldErrors);
      } else setError("Network error");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus /> Invite member
        </Button>
      </DialogTrigger>
      <DialogContent title="Invite member" description="We email the member a one-time invitation link; they choose their own password when accepting it." className="max-w-2xl">
        {result ? (
          <>
            <InviteLinkBox invite={result} />
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="inv-name" error={errors.name}>
                <Input id="inv-name" name="name" required />
              </Field>
              <Field label="Email" htmlFor="inv-email" error={errors.email}>
                <Input id="inv-email" name="email" type="email" required />
              </Field>
            </div>
            <fieldset>
              <legend className="mb-2 text-xs font-medium">Organization roles {errors.roleIds ? <span className="text-destructive">— {errors.roleIds}</span> : null}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {roles.map((r) => (
                  <label key={r.id} className="flex items-start gap-2 rounded-md border p-2 text-sm hover:bg-accent/50">
                    <Checkbox className="mt-0.5" checked={roleIds.includes(r.id)} onChange={(e) => setRoleIds((ids) => (e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id)))} />
                    <span>
                      <span className="font-medium">{r.name}</span>
                      {r.description ? <span className="block text-xs text-muted-foreground">{r.description}</span> : null}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {companies.length ? (
              <fieldset>
                <legend className="mb-2 text-xs font-medium">Assign companies (optional)</legend>
                <div className="grid max-h-48 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {companies.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-sm">
                      <label className="flex min-w-0 items-center gap-2">
                        <Checkbox
                          checked={!!selected[c.id]}
                          onChange={(e) =>
                            setSelected((s) => {
                              const n = { ...s };
                              if (e.target.checked) n[c.id] = { approver: false };
                              else delete n[c.id];
                              return n;
                            })
                          }
                        />
                        <span className="truncate">{c.name}</span>
                      </label>
                      {selected[c.id] ? (
                        <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                          <Checkbox checked={selected[c.id]!.approver} onChange={(e) => setSelected((s) => ({ ...s, [c.id]: { approver: e.target.checked } }))} /> Approver
                        </label>
                      ) : null}
                    </div>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending ? <LoaderCircle className="animate-spin" /> : null} Send invitation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
