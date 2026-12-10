"use client";

// The Clients tab of the portal's SEO Fixes page: every ACTIVE client, with its last scan, the next
// weekly scan and the cap. Run now scans the client. Agency users switch a client's weekly scan on or
// off in the row; a team ADMIN / MANAGER (host "team") opens the team's settings sheet instead, which
// also sets the cap (team only).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalSeoScanNow, setPortalSeoFixEnabled } from "@/actions/portal-tools/seo-fixes";
import { Switch } from "@/components/ui/switch";
import { SeoFixSettingsSheet } from "@/components/tools/seo-fixes/SeoFixSettingsSheet";
import type { SeoFixHost } from "@/components/tools/seo-fixes/seo-fix-actions";
import type { SeoClientToolRow } from "@/lib/tool-pages/seo-fixes";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";

function WeeklySwitch({ row }: { row: SeoClientToolRow }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
      Weekly scan
      <Switch
        checked={row.enabled}
        disabled={pending}
        aria-label={`Weekly scan for ${row.businessName}`}
        onCheckedChange={(on) =>
          start(async () => {
            try {
              const r = await setPortalSeoFixEnabled(row.clientAccountId, on);
              if (!r.ok) toast.error(r.message);
              else router.refresh();
            } catch {
              toast.error(portalErrorText("other"));
            }
          })
        }
      />
    </label>
  );
}

export function SeoFixesClientsTab({
  paged,
  canWrite,
  canRunNow,
  host,
}: {
  paged: Paged<SeoClientToolRow>;
  canWrite: boolean;
  canRunNow: boolean;
  host: SeoFixHost;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState<SeoClientToolRow | null>(null);
  const rowOf = (r: ToolClientRow) => r as SeoClientToolRow;

  async function runNow(clientAccountId: string) {
    try {
      const r = await runPortalSeoScanNow(clientAccountId);
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      toast.success(r.message);
      router.refresh();
    } catch {
      toast.error(portalErrorText("other"));
    }
  }

  return (
    <>
      <ToolClientsTable
        rows={paged.items}
        paged={paged}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        onOpen={host === "team" ? (r) => setSettings(rowOf(r)) : undefined}
        rowActions={host === "portal" && canWrite ? (r) => <WeeklySwitch row={rowOf(r)} /> : undefined}
      />
      {host === "team" ? (
        <SeoFixSettingsSheet
          key={settings?.clientAccountId ?? "none"}
          row={settings ? { id: settings.clientAccountId, businessName: settings.businessName, enabled: settings.enabled, cap: settings.cap } : null}
          onClose={(changed) => {
            setSettings(null);
            if (changed) router.refresh();
          }}
        />
      ) : null}
    </>
  );
}
