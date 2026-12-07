"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, Field, Input } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { InviteLinkBox } from "./invite-dialog";

export function MemberEditor({
  member,
  roles,
  isSelf,
}: {
  member: { id: string; name: string; email: string; status: string; roleIds: string[] };
  roles: { id: string; name: string; description: string | null; grantable: boolean }[];
  isSelf: boolean;
}) {
  const router = useRouter();
  const [name, setName] = React.useState(member.name);
  const [email, setEmail] = React.useState(member.email);
  const [roleIds, setRoleIds] = React.useState(member.roleIds);
  const [pending, setPending] = React.useState(false);
  const [msg, setMsg] = React.useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [invite, setInvite] = React.useState<{ inviteUrl: string; expiresAt: string } | null>(null);

  async function call(body: Record<string, unknown>, ok: string) {
    setPending(true);
    setMsg(null);
    try {
      await api(`/api/members/${member.id}`, { method: "PATCH", body });
      setMsg({ kind: "success", text: ok });
      router.refresh();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Failed" });
    } finally {
      setPending(false);
    }
  }
  async function resend() {
    setPending(true);
    setMsg(null);
    try {
      setInvite(await api(`/api/members/${member.id}/resend-invite`, { method: "POST" }));
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Failed" });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {msg ? <Alert variant={msg.kind}>{msg.text}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Profile &amp; organization roles</CardTitle>
          <CardDescription>Organization roles apply in every company this member can access.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="Name" htmlFor="m-name">
            <Input id="m-name" value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm" />
          </Field>
          <Field
            label="Sign-in email"
            htmlFor="m-email"
            hint={isSelf ? "Change your own email under Account security (needs your password)." : "Fixes the address this member signs in with. Their previous address is notified."}
          >
            <Input id="m-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="max-w-sm" disabled={isSelf} autoComplete="off" />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            {roles.map((r) => (
              <label key={r.id} className={`flex items-start gap-2 rounded-md border p-2 text-sm ${r.grantable ? "hover:bg-accent/50" : "opacity-50"}`}>
                <Checkbox
                  className="mt-0.5"
                  disabled={!r.grantable}
                  checked={roleIds.includes(r.id)}
                  onChange={(e) => setRoleIds((ids) => (e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id)))}
                />
                <span>
                  <span className="font-medium">{r.name}</span>
                  {r.description ? <span className="block text-xs text-muted-foreground">{r.description}</span> : null}
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end">
            <Button
              onClick={() => {
                const emailChanged = !isSelf && email.trim().toLowerCase() !== member.email;
                if (emailChanged && !confirm(`Change this member's sign-in email to ${email.trim()}? They'll sign in with the new address from now on.`)) return;
                void call({ name, roleIds, ...(emailChanged ? { email: email.trim() } : {}) }, emailChanged ? "Member updated — sign-in email changed." : "Member updated.");
              }}
              disabled={pending || roleIds.length === 0}
            >
              {pending ? <LoaderCircle className="animate-spin" /> : null} Save
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Account status</CardTitle>
          <CardDescription>Deactivating immediately signs the member out everywhere and blocks sign-in.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {invite ? <InviteLinkBox url={invite.inviteUrl} expiresAt={invite.expiresAt} /> : null}
          {member.status === "pending" ? (
            <div className="flex flex-col gap-2">
              <Alert variant="warning">This person signed up and is waiting for approval. Pick at least one role above, then approve.</Alert>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={pending || roleIds.length === 0} onClick={() => call({ name, roleIds, status: "active" }, "Member approved. They can sign in now.")}>
                  Approve with selected roles
                </Button>
                <Button variant="destructive" size="sm" disabled={pending} onClick={() => confirm("Reject this sign-up request?") && call({ status: "deactivated" }, "Request rejected.")}>
                  Reject
                </Button>
              </div>
            </div>
          ) : (
          <div className="flex flex-wrap gap-2">
            {member.status === "invited" ? (
              <Button variant="outline" size="sm" onClick={resend} disabled={pending}>
                Generate new invitation link
              </Button>
            ) : null}
            {member.status !== "deactivated" ? (
              <Button
                variant="destructive"
                size="sm"
                disabled={pending || isSelf}
                onClick={() => confirm("Deactivate this member?") && call({ status: "deactivated" }, "Member deactivated.")}
              >
                Deactivate member
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled={pending} onClick={() => call({ status: "active" }, "Member reactivated.")}>
                Reactivate member
              </Button>
            )}
          </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
