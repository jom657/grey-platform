"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getClientReadiness } from "@/actions/blog-content";
import type { ClientReadiness } from "@/lib/blog/content-runs";
import { ClientServicesCard } from "@/components/tools/photos/ClientServicesCard";

/** What this client still needs before a post can be written, each with its fix. */
export function FinishSetupDialog({
  clientAccountId,
  clientName,
  onOpenChange,
  onChanged,
}: {
  clientAccountId: string;
  clientName: string;
  onOpenChange: (o: boolean) => void;
  onChanged: () => void;
}) {
  const [readiness, setReadiness] = useState<(ClientReadiness & { canOpenClients: boolean }) | null>(null);

  useEffect(() => {
    let live = true;
    getClientReadiness(clientAccountId).then((r) => live && setReadiness(r));
    return () => {
      live = false;
    };
  }, [clientAccountId]);

  const needsClientPage = readiness?.missing.filter((m) => m !== "SERVICES") ?? [];
  const close = (open: boolean) => {
    if (!open) onChanged();
    onOpenChange(open);
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Finish setup{clientName ? ` for ${clientName}` : ""}</DialogTitle>
          <DialogDescription>A post can be written once these are filled in.</DialogDescription>
        </DialogHeader>
        {!readiness ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : readiness.cancelled ? (
          <p className="text-[13px]">This client is cancelled, so no posts can be written for them.</p>
        ) : readiness.missing.length === 0 ? (
          <p className="text-[13px]">Everything is filled in. You can write posts for this client now.</p>
        ) : (
          <div className="space-y-3">
            {needsClientPage.length > 0 && (
              <div className="rounded-lg border border-border/60 px-3 py-2.5 text-[13px]">
                <p>
                  {readiness.canOpenClients ? "Add the " : "Ask an admin or manager to add the "}
                  {needsClientPage.map((m) => (m === "AI_CONTEXT" ? "AI Context" : "website")).join(" and ")} on the Clients page.
                </p>
                {readiness.canOpenClients && (
                  <Link href="/analytics/clients" className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium text-primary underline-offset-2 hover:underline">
                    Open Clients
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                )}
              </div>
            )}
            {readiness.missing.includes("SERVICES") && <ClientServicesCard clientId={clientAccountId} hideWhenFilled />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
