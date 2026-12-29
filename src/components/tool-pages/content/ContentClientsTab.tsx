"use client";

// The Clients tab of the portal's Content page: one row per client on Blog & Social. The name opens
// the client's settings (also opened by ?settings=<id>, the Fix link of a client that needs setup);
// Run now writes the client's next post. A team ADMIN / MANAGER (host "team") gets the team's Blog
// settings sheet on the team actions, so the team-only settings (cadence, Make due now, design,
// connections) really save; everyone else gets the portal sheet, which takes the agency's fields only.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalContentNow } from "@/actions/portal-tools/content";
import { BlogSettingsSheet } from "@/components/automations/BlogSettingsSheet";
import type { ContentHost } from "@/components/tools/content/content-actions";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";
import { ContentClientSheet } from "./ContentClientSheet";

type Open = { clientAccountId: string; businessName: string };

export function ContentClientsTab({
  paged,
  canWrite,
  canRunNow,
  host,
  openSettings,
  notOn = 0,
}: {
  paged: Paged<ToolClientRow>;
  canWrite: boolean;
  canRunNow: boolean;
  host: ContentHost;
  /** A client id from ?settings=, opened on load when it is one of these rows. */
  openSettings?: string;
  /** How many of the agency's clients aren't on Content (the table lists only those that are). */
  notOn?: number;
}) {
  const router = useRouter();
  const first = openSettings ? paged.items.find((r) => r.clientAccountId === openSettings) : undefined;
  const [open, setOpen] = useState<Open | null>(first ? { clientAccountId: first.clientAccountId, businessName: first.businessName } : null);

  async function runNow(clientAccountId: string) {
    try {
      const res = await runPortalContentNow(clientAccountId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Writing the next post. It will show in To review when it's ready.");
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
        note={notOn > 0 ? `${notOn} more ${notOn === 1 ? "client isn't" : "clients aren't"} using Content.` : undefined}
        onRunNow={runNow}
        onOpen={(row) => setOpen({ clientAccountId: row.clientAccountId, businessName: row.businessName })}
      />
      {open && host === "team" ? (
        <BlogSettingsSheet
          key={open.clientAccountId}
          clientAccountId={open.clientAccountId}
          clientName={open.businessName}
          scheduled
          open
          onOpenChange={(o) => {
            if (!o) {
              setOpen(null);
              router.refresh();
            }
          }}
        />
      ) : null}
      {open && host === "portal" ? (
        <ContentClientSheet
          key={open.clientAccountId}
          clientAccountId={open.clientAccountId}
          clientName={open.businessName}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && setOpen(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </>
  );
}
