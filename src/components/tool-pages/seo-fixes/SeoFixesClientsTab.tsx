"use client";

// The Clients tab of the portal's SEO Fixes page: every ACTIVE client, with its last scan, the next
// weekly scan and the cap. Run now scans the client. The row's switch turns a client's
// weekly scan on or off; a team ADMIN / MANAGER (host "team") also opens the team's settings sheet, which
// sets the cap (team only).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalSeoScanNow, setPortalSeoFixEnabled } from "@/actions/portal-tools/seo-fixes";
import { SeoFixSettingsSheet } from "@/components/tools/seo-fixes/SeoFixSettingsSheet";
import type { SeoFixHost } from "@/components/tools/seo-fixes/seo-fix-actions";
import type { SeoClientToolRow } from "@/lib/tool-pages/seo-fixes";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";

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
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        onOpen={host === "team" ? (r) => setSettings(rowOf(r)) : undefined}
        rowSwitch={{
          label: "Weekly scan",
          isOn: (r) => rowOf(r).enabled,
          // Also while Search Console is missing: the client can still be switched off.
          canSwitch: () => true,
          save: async (r, on) => {
            const res = await setPortalSeoFixEnabled(r.clientAccountId, on);
            return res.ok ? { ok: true } : { ok: false, error: res.message };
          },
        }}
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
