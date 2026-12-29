"use client";

// The Clients tab of the portal's Business Profile page: the shared clients table, where a client's
// name opens its settings sheet and Run now fetches its new reviews.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalGbpNow, savePortalGbpSettings } from "@/actions/portal-tools/gbp";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";
import { GbpClientSettingsSheet } from "./GbpClientSettingsSheet";
import type { GbpHost } from "./gbp-ui";

export function GbpClientsTab({ paged, canWrite, canRunNow, host }: {
  paged: Paged<ToolClientRow>;
  canWrite: boolean;
  canRunNow: boolean;
  host: GbpHost;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<{ id: string; businessName: string } | null>(null);

  async function runNow(clientAccountId: string) {
    try {
      const res = await runPortalGbpNow(clientAccountId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Checked for new reviews. Reply drafts follow within 15 minutes.");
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
        rowSwitch={{
          label: "Business Profile",
          save: (row, on) => savePortalGbpSettings(row.clientAccountId, { enabled: on }),
          onHint: "Open Settings to choose replies, monitoring and posts.",
        }}
        onOpen={(row) => setOpen({ id: row.clientAccountId, businessName: row.businessName })}
      />
      <GbpClientSettingsSheet client={open} onClose={() => setOpen(null)} host={host} readOnly={!canWrite} />
    </>
  );
}
