"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Checkbox, Field, Input } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

type Perm = { key: string; category: string; description: string };

export function RoleEditor({
  permissions,
  role,
  ownPermissions,
}: {
  permissions: Perm[];
  role?: { id: string; name: string; description: string | null; permissions: string[] };
  ownPermissions: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(role?.name ?? "");
  const [description, setDescription] = React.useState(role?.description ?? "");
  const [selected, setSelected] = React.useState<string[]>(role?.permissions ?? []);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const own = new Set(ownPermissions);
  const categories = [...new Set(permissions.map((p) => p.category))];

  async function save() {
    setPending(true);
    setError(null);
    try {
      await api(role ? `/api/roles/${role.id}` : "/api/roles", { method: role ? "PATCH" : "POST", body: { name, description: description || null, permissions: selected } });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setPending(false);
    }
  }
  async function del() {
    if (!role || !confirm(`Delete role "${role.name}"?`)) return;
    setPending(true);
    try {
      await api(`/api/roles/${role.id}`, { method: "DELETE" });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {role ? (
          <Button variant="ghost" size="sm">
            Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus /> Custom role
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={role ? `Edit ${role.name}` : "Create custom role"} description="You can only include permissions you hold yourself." className="max-w-3xl">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role name" htmlFor="role-name">
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="role-desc">
            <Input id="role-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {categories.map((cat) => (
            <fieldset key={cat} className="rounded-md border p-3">
              <legend className="px-1 text-xs font-semibold">{cat}</legend>
              <div className="flex flex-col gap-1.5">
                {permissions
                  .filter((p) => p.category === cat)
                  .map((p) => (
                    <label key={p.key} className={`flex items-start gap-2 text-sm ${own.has(p.key) ? "" : "opacity-50"}`} title={p.key}>
                      <Checkbox
                        className="mt-0.5"
                        disabled={!own.has(p.key)}
                        checked={selected.includes(p.key)}
                        onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p.key] : s.filter((x) => x !== p.key)))}
                      />
                      {p.description}
                    </label>
                  ))}
              </div>
            </fieldset>
          ))}
        </div>
        <DialogFooter>
          {role ? (
            <Button variant="ghost" className="text-destructive sm:mr-auto" onClick={del} disabled={pending}>
              Delete role
            </Button>
          ) : null}
          <Button onClick={save} disabled={pending || name.trim().length < 2}>
            {pending ? <LoaderCircle className="animate-spin" /> : null} Save role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
