"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { approvePortalIntake, rejectPortalIntake } from "@/actions/portal-intake";
import type { SubmissionRow } from "@/lib/intake/submissions";

type Duplicate = { id: string; clientAccountId: string; name: string };

/**
 * The start-form review queue. It runs inside the portal for both hosts (an agency's staff and
 * the team working in that agency), so it always calls the portal actions; readOnly (a team
 * MEMBER) hides Approve and Reject.
 */
export function IntakeQueueCard({ rows, readOnly }: { rows: SubmissionRow[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const open = rows.filter((r) => r.status === "PENDING");
  const done = rows.filter((r) => r.status !== "PENDING");

  function approve(id: string, force = false) {
    startTransition(async () => {
      let r: Awaited<ReturnType<typeof approvePortalIntake>>;
      try {
        r = await approvePortalIntake(id, force);
      } catch {
        toast.error("Couldn't approve. Try again.");
        return;
      }
      if (r.ok) {
        setDuplicate(null);
        toast.success("Client created");
        router.refresh();
      } else if ("duplicate" in r) {
        setDuplicate({ id, ...r.duplicate });
      } else {
        setDuplicate(null);
        toast.error(r.error);
        router.refresh();
      }
    });
  }

  function reject() {
    const id = rejecting;
    if (!id) return;
    startTransition(async () => {
      let r: Awaited<ReturnType<typeof rejectPortalIntake>>;
      try {
        r = await rejectPortalIntake(id, reason);
      } catch {
        toast.error("Couldn't reject. Try again.");
        return;
      }
      if (r.ok) {
        setRejecting(null);
        setReason("");
        router.refresh();
      } else {
        toast.error(r.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Inbox className="h-4 w-4 text-primary" />
          Start form submissions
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
                {r.answers.length > 0 && (
                  <button
                    type="button"
                    className="mt-1.5 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    aria-expanded={expanded === r.id}
                    onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                  >
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded === r.id ? "rotate-180" : ""}`} />
                    {expanded === r.id ? "Hide answers" : "Show answers"}
                  </button>
                )}
              </div>
              {!readOnly && (
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => setRejecting(r.id)}>
                    Reject
                  </Button>
                  <Button size="sm" disabled={pending} onClick={() => approve(r.id)}>
                    Approve
                  </Button>
                </div>
              )}
            </div>
            {expanded === r.id && <AnswerList answers={r.answers} />}
          </div>
        ))}
        {done.length > 0 && (
          <div className="mt-2 border-t border-border/60 pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recently reviewed</p>
            <ul className="flex flex-col gap-1.5 text-sm">
              {done.map((r) => (
                <li key={r.id}>
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      className="inline-flex min-w-0 items-center gap-1 text-left text-foreground hover:underline"
                      aria-expanded={expanded === r.id}
                      onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${expanded === r.id ? "rotate-180" : ""}`}
                      />
                      <span className="truncate">{r.businessName}</span>
                    </button>
                    {r.status === "APPROVED" && r.clientAccountId ? (
                      <Link href={`/portal/clients/${r.clientAccountId}`} className="shrink-0 text-xs text-primary hover:underline">
                        Approved
                      </Link>
                    ) : (
                      <span className="shrink-0 text-xs text-muted-foreground">{r.status === "APPROVED" ? "Approved" : "Rejected"}</span>
                    )}
                  </div>
                  {r.status === "REJECTED" && r.rejectReason && (
                    <p className="text-xs text-muted-foreground">{r.rejectReason}</p>
                  )}
                  {expanded === r.id && <AnswerList answers={r.answers} />}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>

      <Dialog open={duplicate !== null} onOpenChange={(o) => !o && setDuplicate(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Possible duplicate
            </DialogTitle>
            <DialogDescription>This looks like {duplicate?.name}. Approve anyway?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {duplicate && (
              <Button variant="outline" asChild>
                <Link href={`/portal/clients/${duplicate.clientAccountId}`}>Open that client</Link>
              </Button>
            )}
            <Button disabled={pending} onClick={() => duplicate && approve(duplicate.id, true)}>
              Approve anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejecting !== null}
        onOpenChange={(o) => {
          if (!o) {
            setRejecting(null);
            setReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject submission</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="intake-reject-reason">Reason (only your team sees it)</Label>
            <Textarea id="intake-reject-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={reject}>
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function AnswerList({ answers }: { answers: { label: string; value: string }[] }) {
  if (answers.length === 0) return <p className="mt-2 text-xs text-muted-foreground">No answers saved.</p>;
  return (
    <dl className="mt-2 grid gap-1.5 border-t border-border/60 pt-2 text-sm">
      {answers.map((a, i) => (
        <div key={`${a.label}-${i}`}>
          <dt className="text-xs text-muted-foreground">{a.label}</dt>
          <dd className="whitespace-pre-wrap break-words text-foreground">{a.value}</dd>
        </div>
      ))}
    </dl>
  );
}
