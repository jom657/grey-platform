"use client";

// Add one client (spec §5.3): name, website, reporting day. If a found business has that domain
// the dialog shows what will be linked and asks to confirm; otherwise the client is created with
// nothing linked. The same server action and re-validation as the bulk path.
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createAndLink } from "@/actions/agency-workspace";
import type { MatchRow } from "@/lib/agency-workspace/match";
import { SERVICE_LABEL, SERVICE_ORDER, buildAddOneSelection, runCreate, type AddOneResult } from "@/lib/agency-workspace/add-clients-state";

export function AddOneClient({
  agencyId,
  scope = "portal",
  rows,
  open,
  onOpenChange,
  onDone,
}: {
  agencyId: string;
  scope?: "portal" | "team";
  rows: MatchRow[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [reportDay, setReportDay] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Extract<AddOneResult, { ok: true }> | null>(null);
  const [pending, start] = useTransition();

  function reset() {
    setName("");
    setWebsite("");
    setReportDay("");
    setError(null);
    setConfirm(null);
  }

  function send(r: Extract<AddOneResult, { ok: true }>) {
    start(async () => {
      const out = await runCreate(agencyId, [r.selection], (a, s) => createAndLink(a, s, scope));
      if (!out.ok) {
        setError(out.message);
        return;
      }
      toast.success(out.message);
      out.skipped.forEach((s) => toast.error(s));
      reset();
      onOpenChange(false);
      onDone();
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const r = buildAddOneSelection(rows, { name, website, reportDay });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    if (r.row) setConfirm(r);
    else send(r);
  }

  const found = confirm?.row;
  const services = found ? SERVICE_ORDER.filter((s) => confirm!.selection.picks.some((p) => p.service === s)).map((s) => SERVICE_LABEL[s]) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add one client</DialogTitle>
          <DialogDescription>We check the website against the Google accounts you&apos;ve connected.</DialogDescription>
        </DialogHeader>
        {confirm && found ? (
          <div className="space-y-3 text-sm">
            <p className="text-foreground">
              Found <b>{found.businessName}</b> on {found.key}.{" "}
              {services.length ? `${confirm.selection.clientAccountId ? "Link" : "Create the client and link"}: ${services.join(", ")}.` : "Nothing new to link."}
            </p>
            {error && <p role="alert" className="text-bad">{error}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)} disabled={pending}>Back</Button>
              <Button onClick={() => send(confirm)} disabled={pending}>{pending ? "Working…" : "Confirm"}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-one-name">Business name</Label>
              <Input id="add-one-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-one-site">Website</Label>
              <Input id="add-one-site" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="example.com" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-one-day">Reporting day (1 to 31)</Label>
              <Input id="add-one-day" value={reportDay} onChange={(e) => setReportDay(e.target.value)} inputMode="numeric" className="w-28" autoComplete="off" />
            </div>
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
              <Button type="submit" disabled={pending}>{pending ? "Working…" : "Add client"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
