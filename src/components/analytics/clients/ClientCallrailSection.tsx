"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  listCallrailCompanies,
  setClientCallrail,
  type CallrailCompanyOption,
} from "@/actions/client-callrail";

export function ClientCallrailSection({
  clientAccountId,
  companyId: savedCompanyId,
  leadsEnabled: savedEnabled,
}: {
  clientAccountId: string;
  companyId: string | null;
  leadsEnabled: boolean;
}) {
  const [companies, setCompanies] = useState<CallrailCompanyOption[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [companyId, setCompanyId] = useState(savedCompanyId ?? "");
  const [enabled, setEnabled] = useState(savedEnabled);
  const [pending, start] = useTransition();

  useEffect(() => {
    let active = true;
    listCallrailCompanies(clientAccountId)
      .then((list) => active && setCompanies(list))
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
  }, [clientAccountId]);

  if (loadError) {
    return (
      <p className="text-[12px] text-muted-foreground">
        Connect CallRail on this client&apos;s agency first (Settings → Agencies).
      </p>
    );
  }
  if (!companies) return <p className="text-[12px] text-muted-foreground">Loading CallRail companies...</p>;

  function save() {
    const company = companies?.find((c) => c.companyId === companyId);
    start(async () => {
      const r = await setClientCallrail(clientAccountId, {
        accountId: company?.accountId ?? null,
        companyId: company?.companyId ?? null,
        leadsEnabled: enabled,
      });
      if (!r.ok) {
        toast.error(r.error);
      } else if (r.noGroup) {
        toast.warning("Saved, but no WhatsApp group is linked to this client's project yet. Leads won't send until one is.");
      } else {
        toast.success("CallRail saved");
      }
    });
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="callrail-company" className="text-[13px] font-medium">
          CallRail company
        </Label>
        <select
          id="callrail-company"
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="">Not linked</option>
          {companies.map((c) => (
            <option key={c.companyId} value={c.companyId}>
              {c.name} ({c.accountName})
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background/30 px-3.5 py-2.5">
        <div>
          <Label htmlFor="callrail-leads" className="text-[13px] font-medium">
            Send call leads to WhatsApp
          </Label>
          <p className="text-[11px] text-muted-foreground">
            New calls only, sent to the client&apos;s group from the agency&apos;s number.
          </p>
        </div>
        <Switch id="callrail-leads" checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={save}>
          {pending ? "Saving..." : "Save CallRail"}
        </Button>
      </div>
    </div>
  );
}
