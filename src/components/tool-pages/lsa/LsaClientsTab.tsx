"use client";

// The Clients tab of the portal's Local Services Ads page: 30 days of leads, then one row per linked
// LSA account. A row opens in place (LsaClientPanel: what's missing, the replies, the newest leads);
// with one client it starts open. Settings opens the account's dialog (also opened by ?settings=<id>),
// the lead count opens the account's inbox, and Run now pulls its new leads. A team ADMIN / MANAGER (host
// "team") loads and saves settings through the team actions, so the team-only switches they see really
// save; everyone else goes through the portal action, which takes the agency's fields only. Either way
// the dialog has the on/off switch. The team host also gets the team-only tools the old team page had:
// "Send report now" in the dialog and "Analyze leads" in the row's menu (team actions, each with its
// own requireAdminOrManager guard).
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { getPortalLsaSettings, runPortalLsaNow, savePortalLsaSettings } from "@/actions/portal-tools/lsa";
import {
  analyzeClientLsaLeads,
  getLsaConfig,
  sendClientLsaWeeklyReportNow,
  toggleLsaAutomation,
  upsertLsaConfig,
} from "@/actions/lsa-automation";
import type { LsaInsights } from "@/lib/tool-pages/lsa-insights";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";
import { RowSettingsButton } from "../opened-row";
import { formatRunTime, ToolClientsTable, type ToolColumn } from "../ToolClientsTable";
import { LsaActivity } from "./LsaActivity";
import { delayText, LsaClientPanel } from "./LsaClientPanel";
import { LsaConfigDialog, type LsaConfigActions, type LsaConfigHost } from "./LsaConfigDialog";

type Open = { lsaCustomerId: string; businessName: string };

/** The settings dialog's load / save for this host. */
function settingsActions(host: LsaConfigHost, id: string): LsaConfigActions {
  if (host === "portal") {
    return { load: () => getPortalLsaSettings(id), save: (patch) => savePortalLsaSettings(id, patch) };
  }
  return {
    load: () => getLsaConfig(id),
    // Save the form, then switch the account on or off (the team action that also checks the tool).
    save: async ({ enabled, ...patch }) => {
      const res = await upsertLsaConfig({ ...patch, lsaCustomerId: id });
      if ("error" in res || enabled === undefined) return res;
      return toggleLsaAutomation(id, enabled);
    },
    sendWeeklyReport: () => sendClientLsaWeeklyReportNow(id),
  };
}

/** The client's own name: a client with two ids has rows named "Name · <id>" (saved as the config's business name). */
const openFor = (row: ToolClientRow): Open => {
  const id = row.rowKey!;
  const suffix = ` · ${id}`;
  return { lsaCustomerId: id, businessName: row.businessName.endsWith(suffix) ? row.businessName.slice(0, -suffix.length) : row.businessName };
};

export function LsaClientsTab({
  paged,
  insights,
  canWrite,
  canRunNow,
  host,
  openSettings,
}: {
  paged: Paged<ToolClientRow>;
  insights?: LsaInsights;
  canWrite: boolean;
  canRunNow: boolean;
  host: LsaConfigHost;
  /** An LSA id from ?settings=, opened on load when it is one of these rows. */
  openSettings?: string;
}) {
  const router = useRouter();
  const first = openSettings ? paged.items.find((r) => r.rowKey === openSettings) : undefined;
  const [open, setOpen] = useState<Open | null>(first ? openFor(first) : null);
  const [expanded, setExpanded] = useState<string | null>(paged.items.length === 1 ? (paged.items[0].rowKey ?? null) : null);
  const of = (row: ToolClientRow) => insights?.byAccount[row.rowKey!];

  const columns: ToolColumn[] = [
    {
      key: "leads",
      label: "Leads, 30 days",
      sortValue: (row) => of(row)?.leads ?? null,
      // Hidden by the table's own width, not the screen's: the sidebar takes part of the screen.
      className: "hidden whitespace-nowrap @min-[725px]:table-cell",
      cell: (row) => {
        const i = of(row);
        if (!i) return "-";
        return (
          <span className="inline-flex items-baseline gap-2">
            <Link
              href={`/portal/tools/lsa/${row.rowKey}`}
              aria-label={`${i.leads} leads: open ${row.businessName}'s inbox`}
              className={cn(
                "-mx-1 rounded-sm px-1 tabular-nums underline decoration-border underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring",
                i.leads > 0 ? "font-semibold text-foreground" : "text-muted-foreground",
              )}
            >
              {i.leads}
            </Link>
            {i.waiting > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
                <span aria-hidden className="size-1.5 rounded-full bg-warn" />{i.waiting} waiting
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "reply",
      label: "First reply",
      sortValue: (row) => of(row)?.replyMinutes ?? null,
      className: "hidden whitespace-nowrap text-muted-foreground @min-[965px]:table-cell",
      cell: (row) => {
        const m = of(row)?.replyMinutes;
        return m == null ? "-" : `After ${delayText(m)}`;
      },
    },
    {
      key: "checked",
      label: "Last check",
      sortValue: (row) => (row.last ? Date.parse(row.last) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[1126px]:table-cell",
      cell: (row) => formatRunTime(row.last),
    },
  ];

  async function runNow(_clientAccountId: string, row: ToolClientRow) {
    try {
      const res = await runPortalLsaNow(row.rowKey!);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Checked for new leads.");
      router.refresh();
    } catch {
      toast.error(portalErrorText("other"));
    }
  }

  async function analyze(lsaCustomerId: string) {
    try {
      const res = await analyzeClientLsaLeads(lsaCustomerId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(`Analyzed: ${res.proposed} new proposal${res.proposed === 1 ? "" : "s"}.`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't analyze the leads.");
    }
  }

  return (
    <div className="space-y-4">
      {insights ? (
        <LsaActivity days={insights.days} waiting={Object.values(insights.byAccount).reduce((n, i) => n + i.waiting, 0)} />
      ) : null}
      <ToolClientsTable
        rows={paged.items}
        columns={columns}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        rowSwitch={{
          label: "Auto-reply",
          save: (row, on) => savePortalLsaSettings(row.rowKey!, { enabled: on }),
          onHint: "New message leads get the reply in this client's settings.",
        }}
        onOpen={(row) => setExpanded((cur) => (cur === row.rowKey ? null : row.rowKey!))}
        opensInPlace
        expandedKey={expanded}
        renderExpanded={(row) => {
          const insight = of(row);
          return insight ? (
            <LsaClientPanel id={row.rowKey!} status={row.status} insight={insight} canWrite={canWrite} onSettings={() => setOpen(openFor(row))} />
          ) : null;
        }}
        fixLink={false}
        settingsButton={false}
        rowActions={(row) => <RowSettingsButton name={row.businessName} onClick={() => setOpen(openFor(row))} />}
        endActions={
          host === "team"
            ? (row) => (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={`More for ${row.businessName}`}><MoreHorizontal aria-hidden /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuItem className="flex-col items-start gap-0" onSelect={() => void analyze(row.rowKey!)}>
                      <span className="font-medium">Analyze leads</span>
                      <span className="text-xs text-muted-foreground">Look for leads to rate on Google. Team only.</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            : undefined
        }
      />
      {open ? (
        <LsaConfigDialog
          key={open.lsaCustomerId}
          account={open}
          host={host}
          readOnly={!canWrite}
          showEnabledSwitch
          actions={settingsActions(host, open.lsaCustomerId)}
          onClose={() => setOpen(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
