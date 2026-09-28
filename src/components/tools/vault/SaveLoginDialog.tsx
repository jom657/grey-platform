"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import type { VaultScope } from "@prisma/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveVaultLogin } from "@/actions/vault";

const EMPTY = { clientAccountId: "", name: "", url: "", username: "", password: "", notes: "" };

/**
 * "Save login" — creates a new item in Vaultwarden. Never overwrites: an item
 * with the same name + site already in that collection is refused.
 */
export function SaveLoginDialog({
  open,
  onOpenChange,
  scopes,
  clients,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  scopes: VaultScope[];
  clients?: { id: string; businessName: string }[];
  onSaved: () => void;
}) {
  const [scope, setScope] = useState<VaultScope>(scopes[0]);
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof EMPTY, v: string) => setF((x) => ({ ...x, [k]: v }));

  function close(o: boolean) {
    if (!o) {
      setF(EMPTY);
      setError(null);
    }
    onOpenChange(o);
  }

  function submit() {
    setError(null);
    start(async () => {
      const res = await saveVaultLogin({
        scope,
        clientAccountId: scope === "CLIENT" ? f.clientAccountId : undefined,
        name: f.name,
        url: f.url,
        username: f.username,
        password: f.password,
        notes: f.notes,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success("Saved to Vaultwarden");
      close(false);
      onSaved();
    });
  }

  const label: Record<VaultScope, string> = { CLIENT: "Client", AGENCY_TOOLS: "Tools", AGENCY_COMPANY: "Company" };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save login</DialogTitle>
          <DialogDescription>Stored in Vaultwarden. MagnetOS never keeps the password.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5">
          {scopes.length > 1 && (
            <div className="space-y-1.5">
              <Label>Where</Label>
              <div className="flex gap-1.5">
                {scopes.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScope(s)}
                    className={`rounded-lg px-3 py-1.5 text-[12px] font-medium ring-1 ring-inset transition-colors ${
                      scope === s
                        ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30"
                        : "text-muted-foreground ring-border/50 hover:bg-muted/50"
                    }`}
                  >
                    {label[s]}
                  </button>
                ))}
              </div>
              {scope === "AGENCY_COMPANY" && (
                <p className="text-[11.5px] text-muted-foreground">Only admins and managers can reveal Company logins.</p>
              )}
            </div>
          )}

          {scope === "CLIENT" && (
            <div className="space-y-1.5">
              <Label>Client</Label>
              <Select value={f.clientAccountId} onValueChange={(v) => set("clientAccountId", v)}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Pick a client" />
                </SelectTrigger>
                <SelectContent>
                  {(clients ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.businessName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="vault-name">Platform / account</Label>
            <Input id="vault-name" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. GoDaddy" className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vault-url">URL</Label>
            <Input id="vault-url" value={f.url} onChange={(e) => set("url", e.target.value)} placeholder="https://" className="h-9" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="vault-user">Username / email</Label>
              <Input id="vault-user" value={f.username} onChange={(e) => set("username", e.target.value)} autoComplete="off" className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vault-pw">Password</Label>
              <Input
                id="vault-pw"
                type="password"
                autoComplete="new-password"
                value={f.password}
                onChange={(e) => set("password", e.target.value)}
                className="h-9"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vault-notes">Notes</Label>
            <Textarea id="vault-notes" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} className="text-[13px]" />
          </div>

          {error && (
            <p className="rounded-lg px-3 py-2 text-[12px] bg-rose-500/[0.08] text-rose-700 dark:text-rose-300 ring-1 ring-inset ring-rose-500/20">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button disabled={pending || !f.name.trim() || !f.password} onClick={submit}>
            {pending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save to vault
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
