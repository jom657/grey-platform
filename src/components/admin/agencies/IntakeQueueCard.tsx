"use client";

import { useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { approveIntake, rejectIntake } from "@/actions/intake";

export interface IntakeRow {
  id: string;
  status: string;
  businessName: string;
  contactName: string | null;
  contactEmail: string | null;
  services: string[];
  duplicateOfOtherAgency: boolean;
  projectId: string | null;
  rejectReason: string | null;
  createdAt: string;
}

export function IntakeQueueCard({ rows }: { rows: IntakeRow[] }) {
  const [pending, startTransition] = useTransition();
  const open = rows.filter((r) => r.status === "PENDING");
  const done = rows.filter((r) => r.status !== "PENDING").slice(0, 10);

  function approve(id: string) {
    startTransition(async () => {
      const r = await approveIntake(id);
      if (r.ok) toast.success("Client created");
      else if ("duplicate" in r) toast.warning("This business belongs to another agency. Left in the queue.");
      else toast.error(r.error);
    });
  }

  function reject(id: string) {
    const reason = prompt("Reason (only the team sees it)") ?? "";
    startTransition(async () => {
      const r = await rejectIntake(id, reason);
      if (!r.ok) toast.error(r.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Inbox className="h-4 w-4 text-primary" />
          Intake queue
          {open.length > 0 && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/25">
              {open.length} waiting
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {open.length === 0 && <p className="text-sm text-muted-foreground">Nothing waiting.</p>}
        {open.map((r) => (
          <div key={r.id} className="rounded-xl border border-border/60 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-foreground">{r.businessName}</p>
                <p className="text-xs text-muted-foreground">
                  {[r.contactName, r.contactEmail].filter(Boolean).join(" · ") || "No contact given"} ·{" "}
                  {new Date(r.createdAt).toLocaleString()}
                </p>
                {r.services.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{r.services.join(", ")}</p>}
                {r.duplicateOfOtherAgency && (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Possible duplicate of another agency&apos;s client
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" disabled={pending} onClick={() => reject(r.id)}>
                  Reject
                </Button>
                <Button size="sm" disabled={pending} onClick={() => approve(r.id)}>
                  Approve
                </Button>
              </div>
            </div>
          </div>
        ))}
        {done.length > 0 && (
          <div className="mt-2 border-t border-border/60 pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recently reviewed</p>
            <ul className="flex flex-col gap-1.5 text-sm">
              {done.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3">
                  <span className="truncate text-foreground">{r.businessName}</span>
                  {r.status === "APPROVED" && r.projectId ? (
                    <Link href={`/projects/${r.projectId}`} className="shrink-0 text-xs text-primary hover:underline">
                      Approved
                    </Link>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground" title={r.rejectReason ?? undefined}>
                      Rejected
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
