"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Trash, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Avatar, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

export function LogoUploader({ companyId, name, logoUrl, color }: { companyId: string; name: string; logoUrl: string | null; color?: string | null }) {
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    if (file.size > 2 * 1024 * 1024) return setError("File exceeds 2 MB limit");
    setPending(true);
    const fd = new FormData();
    fd.append("file", file);
    try {
      await api(`/api/companies/${companyId}/logo`, { method: "POST", body: fd });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Upload failed");
    } finally {
      setPending(false);
      if (input.current) input.current.value = "";
    }
  }
  async function remove() {
    setPending(true);
    try {
      await api(`/api/companies/${companyId}/logo`, { method: "DELETE" });
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>PNG, JPEG or WebP up to 2 MB. SVG is not accepted for security reasons.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex items-center gap-4">
          <Avatar name={name} src={logoUrl} color={color} className="size-16 text-lg" />
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()} disabled={pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : <Upload />} Upload
            </Button>
            {logoUrl ? (
              <Button type="button" variant="ghost" size="sm" onClick={remove} disabled={pending}>
                Remove
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function CompanyDangerZone({ companyId, name, status }: { companyId: string; name: string; status: "active" | "inactive" }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  async function toggle() {
    setPending(true);
    setError(null);
    try {
      await api(`/api/companies/${companyId}`, { method: "PATCH", body: { status: status === "active" ? "inactive" : "active" } });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setPending(false);
    }
  }
  async function del() {
    setPending(true);
    setError(null);
    try {
      await api(`/api/companies/${companyId}`, { method: "DELETE", body: { confirmName: confirm } });
      router.push("/companies");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
      setPending(false);
    }
  }

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle>Status &amp; deletion</CardTitle>
        <CardDescription>Deactivated companies stay visible but are excluded from new work. Deletion hides the company everywhere; records are retained for audit.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={toggle} disabled={pending}>
            {status === "active" ? "Deactivate company" : "Reactivate company"}
          </Button>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="destructive" size="sm">
                <Trash /> Delete company
              </Button>
            </DialogTrigger>
            <DialogContent title="Delete company" description={`Type "${name}" to confirm. This removes it from all views for every user.`}>
              <Field label="Company name" htmlFor="confirm-name">
                <Input id="confirm-name" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
              </Field>
              {error ? <Alert variant="error">{error}</Alert> : null}
              <DialogFooter>
                <Button variant="destructive" onClick={del} disabled={pending || confirm !== name}>
                  {pending ? <LoaderCircle className="animate-spin" /> : null} Delete company
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  );
}
