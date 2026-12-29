"use client";

// The Clients tab of the portal's Local Services Ads page: one row per linked LSA account. The name
// opens the account's settings (also opened by ?settings=<id>, the Fix link of a row without
// settings), Leads opens the account's inbox, and Run now pulls its new leads. A team ADMIN /
// MANAGER (host "team") loads and saves settings through the team actions, so the team-only switches
// they see really save; everyone else goes through the portal action, which takes the agency's fields
// only. Either way the dialog has the on/off switch. The team host also gets the team-only tools
// the old team page had: "Send report now" in the dialog and "Analyze leads" per row (team actions,
// each with its own requireAdminOrManager guard).
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getPortalLsaSettings, runPortalLsaNow, savePortalLsaSettings } from "@/actions/portal-tools/lsa";
import {
  analyzeClientLsaLeads,
  getLsaConfig,
  sendClientLsaWeeklyReportNow,
  toggleLsaAutomation,
  upsertLsaConfig,
} from "@/actions/lsa-automation";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";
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
  canWrite,
  canRunNow,
  host,
  openSettings,
}: {
  paged: Paged<ToolClientRow>;
  canWrite: boolean;
  canRunNow: boolean;
  host: LsaConfigHost;
  /** An LSA id from ?settings=, opened on load when it is one of these rows. */
  openSettings?: string;
}) {
  const router = useRouter();
  const first = openSettings ? paged.items.find((r) => r.rowKey === openSettings) : undefined;
  const [open, setOpen] = useState<Open | null>(first ? openFor(first) : null);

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
    <>
      <ToolClientsTable
        rows={paged.items}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        rowSwitch={{
          label: "Auto-reply",
          save: (row, on) => savePortalLsaSettings(row.rowKey!, { enabled: on }),
          onHint: "New message leads get the reply in this client's settings.",
        }}
        onOpen={(row) => setOpen(openFor(row))}
        rowActions={(row) => (
          <>
            {host === "team" ? (
              <button
                type="button"
                className="text-sm font-medium text-primary hover:underline"
                title="Look for leads to rate on Google (team only)"
                onClick={() => analyze(row.rowKey!)}
              >
                Analyze leads
              </button>
            ) : null}
            <Link href={`/portal/tools/lsa/${row.rowKey}`} className="text-sm font-medium text-primary hover:underline">
              Leads
            </Link>
          </>
        )}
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
    </>
  );
}
