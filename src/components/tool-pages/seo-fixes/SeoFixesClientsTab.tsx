"use client";

// The Clients tab of the portal's SEO Fixes page: 12 weeks of done fixes, then every ACTIVE client. A row
// opens in place (SeoClientPanel); with one client it starts open. Run now scans the client. The row's switch turns a client's
// weekly scan on or off; a team ADMIN / MANAGER (host "team") also opens the team's settings sheet, which
// sets the cap (team only).
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalSeoScanNow, setPortalSeoFixEnabled } from "@/actions/portal-tools/seo-fixes";
import { FixPanel } from "@/components/tools/seo-fixes/FixPanel";
import { fmtSigned } from "@/components/tools/seo-fixes/fix-shared";
import { SeoFixSettingsSheet } from "@/components/tools/seo-fixes/SeoFixSettingsSheet";
import type { SeoFixHost } from "@/components/tools/seo-fixes/seo-fix-actions";
import type { SeoInsights } from "@/lib/tool-pages/seo-insights";
import type { SeoClientToolRow } from "@/lib/tool-pages/seo-fixes";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";
import { ActivityChart } from "../ActivityChart";
import { RowSettingsButton } from "../opened-row";
import { formatRunTime, ToolClientsTable, type ToolColumn } from "../ToolClientsTable";
import { portalSeoFixActions, teamHostSeoFixActions } from "./portal-seo-actions";
import { clicksTone, SeoClientPanel } from "./SeoClientPanel";

export function SeoFixesClientsTab({
  paged,
  insights,
  canWrite,
  canRunNow,
  host,
}: {
  paged: Paged<SeoClientToolRow>;
  insights?: SeoInsights;
  canWrite: boolean;
  canRunNow: boolean;
  host: SeoFixHost;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState<SeoClientToolRow | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(paged.items.length === 1 ? paged.items[0].clientAccountId : null);
  const rowOf = (r: ToolClientRow) => r as SeoClientToolRow;
  const of = (row: ToolClientRow) => insights?.byClient[row.clientAccountId];

  const columns: ToolColumn[] = [
    {
      key: "open",
      label: "Open fixes",
      sortValue: (row) => of(row)?.open ?? null,
      // Hidden by the table's own width, not the screen's: the sidebar takes part of the screen.
      className: "hidden whitespace-nowrap @min-[655px]:table-cell",
      cell: (row) => {
        const n = of(row)?.open ?? 0;
        return n === 0 ? <span className="tabular-nums text-muted-foreground">0</span> : (
          <Link href="/portal/tools/seo-fixes?tab=review" aria-label={`${n} open fixes: open To review`} className="rounded-sm font-semibold tabular-nums text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {n}
          </Link>
        );
      },
    },
    {
      key: "clicks",
      label: "Clicks after fixes",
      sortValue: (row) => of(row)?.clicks ?? null,
      className: "hidden whitespace-nowrap @min-[945px]:table-cell",
      cell: (row) => {
        const n = of(row)?.clicks;
        return n == null ? <span className="text-muted-foreground">-</span> : <span className={cn("font-semibold tabular-nums", clicksTone(n))}>{fmtSigned(n)}</span>;
      },
    },
    {
      key: "scan",
      label: "Last scan",
      sortValue: (row) => (row.last ? Date.parse(row.last) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[1110px]:table-cell",
      cell: (row) => formatRunTime(row.last),
    },
  ];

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
    <div className="space-y-4">
      {insights ? (
        <ActivityChart
          buckets={insights.weeks}
          kinds={[{ key: "done", one: "fix done", many: "fixes done", label: "Done" }]}
          one="fix"
          many="fixes"
          unit="week"
          suffix="done in the last 12 weeks"
        />
      ) : null}
      <ToolClientsTable
        rows={paged.items}
        columns={columns}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        onOpen={(row) => setExpanded((cur) => (cur === row.clientAccountId ? null : row.clientAccountId))}
        opensInPlace
        expandedKey={expanded}
        renderExpanded={(row) => {
          const insight = of(row);
          return insight ? <SeoClientPanel row={rowOf(row)} insight={insight} canWrite={canWrite} onFix={setFix} onSettings={host === "team" ? () => setSettings(rowOf(row)) : undefined} /> : null;
        }}
        fixLink={false}
        settingsButton={false}
        rowActions={host === "team" ? (row) => <RowSettingsButton name={row.businessName} onClick={() => setSettings(rowOf(row))} /> : undefined}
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
      <FixPanel
        fixId={fix}
        onClose={() => setFix(null)}
        onChanged={() => router.refresh()}
        actions={host === "team" ? teamHostSeoFixActions : portalSeoFixActions}
        host={host}
        readOnly={!canWrite}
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
    </div>
  );
}
