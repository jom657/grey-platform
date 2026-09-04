"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  getLsaConfig, upsertLsaConfig, toggleLsaAutomation, type LsaAccountView, type LsaConfigInput,
} from "@/actions/lsa-automation";

type Followup = { delayMinutes: number; template: string };

export function LsaAutomationView({ accounts }: { accounts: LsaAccountView[] }) {
  const [rows, setRows] = useState(accounts);
  const [editing, setEditing] = useState<LsaAccountView | null>(null);
  const [pending, startTransition] = useTransition();

  function onToggle(row: LsaAccountView, next: boolean) {
    startTransition(async () => {
      const res = await toggleLsaAutomation(row.lsaCustomerId, next);
      if ("error" in res) {
        toast.error(res.error);
      } else {
        setRows((rs) => rs.map((r) => (r.lsaCustomerId === row.lsaCustomerId ? { ...r, enabled: next } : r)));
        toast.success(next ? "Automation enabled" : "Automation disabled");
      }
    });
  }

  return (
    <Card className="p-0 overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="text-left p-3">Client</th>
            <th className="text-left p-3">LSA customer ID</th>
            <th className="text-left p-3">Project</th>
            <th className="text-left p-3">Enabled</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.lsaCustomerId} className="border-t border-border/60">
              <td className="p-3 font-medium">{row.businessName}</td>
              <td className="p-3 tabular-nums text-muted-foreground">{row.lsaCustomerId}</td>
              <td className="p-3 text-muted-foreground">{row.projectName ?? "—"}</td>
              <td className="p-3">
                <Switch checked={row.enabled} disabled={pending || !row.hasConfig} onCheckedChange={(v) => onToggle(row, v)} />
                {!row.hasConfig && <span className="ml-2 text-xs text-muted-foreground">configure first</span>}
              </td>
              <td className="p-3 text-right">
                <Button size="sm" variant="outline" onClick={() => setEditing(row)}>Configure</Button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No LSA accounts found. Link an LSA customer ID to a client first.</td></tr>
          )}
        </tbody>
      </table>
      {editing && (
        <ConfigDialog
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() => setRows((rs) => rs.map((r) => (r.lsaCustomerId === editing.lsaCustomerId ? { ...r, hasConfig: true } : r)))}
        />
      )}
    </Card>
  );
}

function ConfigDialog({ account, onClose, onSaved }: { account: LsaAccountView; onClose: () => void; onSaved: () => void }) {
  const [initialTemplate, setInitialTemplate] = useState("");
  const [afterHoursTemplate, setAfterHours] = useState("");
  const [noPhoneTemplate, setNoPhone] = useState("");
  const [businessInfo, setBusinessInfo] = useState("");
  const [replyInstructions, setReplyInstructions] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [pending, startTransition] = useTransition();

  // Load existing config when the dialog mounts.
  useEffect(() => {
    startTransition(async () => {
      const cfg = await getLsaConfig(account.lsaCustomerId);
      if (cfg) {
        setInitialTemplate(cfg.initialTemplate);
        setAfterHours(cfg.afterHoursTemplate ?? "");
        setNoPhone(cfg.noPhoneTemplate ?? "");
        setBusinessInfo(cfg.businessInfo ?? "");
        setReplyInstructions(cfg.replyInstructions ?? "");
        setTimezone(cfg.timezone);
        setFollowups(Array.isArray(cfg.followups) ? (cfg.followups as Followup[]) : []);
      } else {
        setInitialTemplate("Hi {name}, thanks for reaching out! When's a good time to talk?");
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.lsaCustomerId]);

  function save() {
    const input: LsaConfigInput = {
      lsaCustomerId: account.lsaCustomerId,
      businessName: account.businessName,
      businessInfo, replyInstructions,
      initialTemplate,
      followups,
      afterHoursTemplate, noPhoneTemplate,
      businessHours: { start: 9, end: 17 },
      timezone,
      alertsEnabled: true,
    };
    startTransition(async () => {
      const res = await upsertLsaConfig(input);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Saved");
      onSaved();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{account.businessName} — LSA config</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label>Initial reply template</Label><Textarea value={initialTemplate} onChange={(e) => setInitialTemplate(e.target.value)} rows={2} /></div>
          <div><Label>After-hours template</Label><Textarea value={afterHoursTemplate} onChange={(e) => setAfterHours(e.target.value)} rows={2} /></div>
          <div><Label>No-phone template</Label><Textarea value={noPhoneTemplate} onChange={(e) => setNoPhone(e.target.value)} rows={2} /></div>
          <div><Label>Business info (for AI drafting)</Label><Textarea value={businessInfo} onChange={(e) => setBusinessInfo(e.target.value)} rows={2} /></div>
          <div><Label>Reply style rules</Label><Textarea value={replyInstructions} onChange={(e) => setReplyInstructions(e.target.value)} rows={2} /></div>
          <div><Label>Timezone</Label><Input value={timezone} onChange={(e) => setTimezone(e.target.value)} /></div>
          <div>
            <Label>Follow-ups (max 4)</Label>
            {followups.map((f, i) => (
              <div key={i} className="flex gap-2 mt-2">
                <Input type="number" className="w-28" value={f.delayMinutes} onChange={(e) => setFollowups((fs) => fs.map((x, j) => j === i ? { ...x, delayMinutes: Number(e.target.value) } : x))} placeholder="mins" />
                <Input value={f.template} onChange={(e) => setFollowups((fs) => fs.map((x, j) => j === i ? { ...x, template: e.target.value } : x))} placeholder="Follow-up message" />
                <Button variant="ghost" size="sm" onClick={() => setFollowups((fs) => fs.filter((_, j) => j !== i))}>✕</Button>
              </div>
            ))}
            {followups.length < 4 && (
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setFollowups((fs) => [...fs, { delayMinutes: 60, template: "" }])}>Add follow-up</Button>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={pending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
