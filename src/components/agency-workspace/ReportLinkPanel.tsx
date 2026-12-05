"use client";

// The client's standing report link. The server keeps it encrypted, so it is shown and can be copied
// any time. A new link keeps the old ones working for 30 days. A preview can copy and open, nothing else.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getReportLinkUrl, revokeReportLink, rotateReportLink } from "@/actions/agency-workspace";

export type ReportLinkRow = { id: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; expired: boolean };

const PREVIEW_NOTE = "Preview is read-only";
const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

export function ReportLinkPanel({
  clientAccountId,
  current,
  links,
  readOnly,
  readOnlyNote = PREVIEW_NOTE,
  scope = "portal",
}: {
  clientAccountId: string;
  current: { url: string; createdAt: string } | null;
  links: ReportLinkRow[];
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, start] = useTransition();

  // The current link's row: the live one with no end date made at the same moment.
  const currentRow = current ? links.find((l) => !l.revokedAt && !l.expired && !l.expiresAt && l.createdAt === current.createdAt) : undefined;
  const others = links.filter((l) => l.id !== currentRow?.id);

  function run(fn: () => Promise<unknown>, failure: string, success?: string) {
    start(async () => {
      try {
        await fn();
        if (success) toast.success(success);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : failure);
      }
    });
  }

  async function copy() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.url);
      toast.success("Report link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  function state(l: ReportLinkRow): string {
    if (l.revokedAt) return `Turned off ${fmt(l.revokedAt)}`;
    if (l.expired && l.expiresAt) return `Expired ${fmt(l.expiresAt)}`;
    if (l.expiresAt) return `Works until ${fmt(l.expiresAt)}`;
    return "Still works";
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Link2 className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Report link</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Anyone with the link can view this client&apos;s report.</p>

      {current ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Input readOnly value={current.url} onFocus={(e) => e.currentTarget.select()} aria-label="Report link" className="min-h-[44px] min-w-0 flex-1" />
          <Button variant="outline" className="min-h-[44px]" onClick={copy}>
            Copy
          </Button>
          <Button asChild variant="outline" className="min-h-[44px]">
            <a href={current.url} target="_blank" rel="noopener noreferrer">
              Open
            </a>
          </Button>
        </div>
      ) : (
        <div className="mt-4">
          <Button
            className="min-h-[44px]"
            disabled={readOnly || pending}
            title={readOnly ? readOnlyNote : undefined}
            onClick={() => run(() => getReportLinkUrl(clientAccountId, scope), "Couldn't make the link.")}
          >
            Make report link
          </Button>
        </div>
      )}

      {current && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" className="min-h-[44px]" disabled={readOnly || pending} title={readOnly ? readOnlyNote : undefined} onClick={() => setConfirmOpen(true)}>
            New link
          </Button>
          <Button
            variant="outline"
            className="min-h-[44px]"
            disabled={readOnly || pending || !currentRow}
            title={readOnly ? readOnlyNote : undefined}
            onClick={() => currentRow && run(() => revokeReportLink(currentRow.id, scope), "Couldn't turn off the link.")}
          >
            Turn off
          </Button>
        </div>
      )}
      {readOnly && <p className="mt-2 text-xs text-muted-foreground">{readOnlyNote}</p>}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make a new report link?</AlertDialogTitle>
            <AlertDialogDescription>The old link keeps working for 30 days.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px]" onClick={() => run(() => rotateReportLink(clientAccountId, scope), "Couldn't make the link.")}>
              New link
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {others.length > 0 && (
        <details className="mt-4">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm text-muted-foreground hover:text-foreground">Old links</summary>
          <ul className="divide-y divide-border">
            {others.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="text-foreground">Created {fmt(l.createdAt)}</p>
                  <p className="text-xs text-muted-foreground">{state(l)}</p>
                </div>
                {!l.revokedAt && !l.expired && (
                  <Button variant="outline" size="sm" className="min-h-[44px]" onClick={() => run(() => revokeReportLink(l.id, scope), "Couldn't turn off the link.")} disabled={readOnly || pending} title={readOnly ? readOnlyNote : undefined}>
                    Turn off
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
