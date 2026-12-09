"use client";

// The Clients tab of the portal's Local Services Ads page: one row per linked LSA account. The name
// opens the account's settings (also opened by ?settings=<id>, the Fix link of a row without
// settings), Leads opens the account's inbox, and Run now pulls its new leads.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getPortalLsaSettings, runPortalLsaNow, savePortalLsaSettings } from "@/actions/portal-tools/lsa";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";
import { LsaConfigDialog, type LsaConfigHost } from "./LsaConfigDialog";

type Open = { lsaCustomerId: string; businessName: string };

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

  return (
    <>
      <ToolClientsTable
        rows={paged.items}
        paged={paged}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        onOpen={(row) => setOpen(openFor(row))}
        rowActions={(row) => (
          <Link href={`/portal/tools/lsa/${row.rowKey}`} className="text-sm font-medium text-primary hover:underline">
            Leads
          </Link>
        )}
      />
      {open ? (
        <LsaConfigDialog
          key={open.lsaCustomerId}
          account={open}
          host={host}
          readOnly={!canWrite}
          actions={{
            load: () => getPortalLsaSettings(open.lsaCustomerId),
            save: (patch) => savePortalLsaSettings(open.lsaCustomerId, patch),
          }}
          onClose={() => setOpen(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </>
  );
}
