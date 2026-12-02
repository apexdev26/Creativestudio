"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, Checkbox, EmptyState, Field, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

export interface CompanyMemberRow {
  userId: string;
  name: string;
  email: string;
  status: string;
  isApprover: boolean;
  companyRoles: { id: string; name: string }[];
}

export function CompanyMembers({
  companyId,
  members,
  candidates,
  roles,
  canManage,
}: {
  companyId: string;
  members: CompanyMemberRow[];
  candidates: { id: string; name: string; email: string }[];
  roles: { id: string; key: string; name: string; isSystem: boolean }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CompanyMemberRow | null>(null);
  const [userId, setUserId] = React.useState("");
  const [isApprover, setIsApprover] = React.useState(false);
  const [roleIds, setRoleIds] = React.useState<string[]>([]);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const available = candidates.filter((c) => !members.some((m) => m.userId === c.id));

  function openFor(row: CompanyMemberRow | null) {
    setEditing(row);
    setUserId(row?.userId ?? "");
    setIsApprover(row?.isApprover ?? false);
    setRoleIds(row?.companyRoles.map((r) => r.id) ?? []);
    setError(null);
    setOpen(true);
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      await api("/api/members/assign-company", { method: "POST", body: { userId, companyId, isApprover, roleIds } });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setPending(false);
    }
  }
  async function remove(uid: string) {
    if (!confirm("Remove this member from the company? Their company-specific roles will also be removed.")) return;
    await api("/api/members/unassign-company", { method: "POST", body: { userId: uid, companyId } }).catch((e) => alert(e.message));
    router.refresh();
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-2 p-4">
        <div>
          <p className="text-sm font-semibold">Assigned members</p>
          <p className="text-xs text-muted-foreground">Members see this company only when assigned (unless they have organization-wide access).</p>
        </div>
        {canManage ? (
          <Button size="sm" onClick={() => openFor(null)} disabled={available.length === 0}>
            <UserPlus /> Assign member
          </Button>
        ) : null}
      </div>
      {members.length === 0 ? (
        <div className="p-4 pt-0">
          <EmptyState title="No members assigned" description="Assign approvers and team members to give them access to this company." />
        </div>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Member</TH>
              <TH>Company roles</TH>
              <TH>Approver</TH>
              <TH>Status</TH>
              {canManage ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {members.map((m) => (
              <TR key={m.userId}>
                <TD>
                  <p className="font-medium">{m.name}</p>
                  <p className="text-xs text-muted-foreground">{m.email}</p>
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {m.companyRoles.length ? m.companyRoles.map((r) => <Badge key={r.id} variant="secondary">{r.name}</Badge>) : <span className="text-xs text-muted-foreground">Org roles only</span>}
                  </div>
                </TD>
                <TD>{m.isApprover ? <Badge variant="success">Approver</Badge> : <span className="text-xs text-muted-foreground">—</span>}</TD>
                <TD>
                  <Badge variant={m.status === "active" ? "success" : m.status === "invited" || m.status === "pending" ? "warning" : "outline"}>{m.status}</Badge>
                </TD>
                {canManage ? (
                  <TD className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => openFor(m)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => remove(m.userId)}>
                      Remove
                    </Button>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger className="hidden" />
        <DialogContent title={editing ? `Edit ${editing.name}` : "Assign member"} description="Company roles add permissions that apply only within this company.">
          {error ? <Alert variant="error">{error}</Alert> : null}
          {!editing ? (
            <Field label="Member" htmlFor="assign-user">
              <Select id="assign-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Select a member…</option>
                {available.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isApprover} onChange={(e) => setIsApprover(e.target.checked)} /> Creative approver for this company
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-xs font-medium">Company-specific roles (optional)</legend>
            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {roles
                .filter((r) => r.key !== "super_admin")
                .map((r) => (
                  <label key={r.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={roleIds.includes(r.id)}
                      onChange={(e) => setRoleIds((ids) => (e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id)))}
                    />
                    {r.name}
                  </label>
                ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button onClick={save} disabled={pending || !userId}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
