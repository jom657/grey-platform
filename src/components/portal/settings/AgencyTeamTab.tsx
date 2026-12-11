"use client";

// Settings → Team: the agency's people. Invite shows the link once (Copy, Email invite); Resend,
// Cancel, Make owner and Remove (with a confirm) per row. The first person invited becomes the owner. A read-only team MEMBER sees the list and no buttons.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  cancelPortalAgencyInvite,
  emailPortalAgencyInvite,
  invitePortalAgencyUser,
  makePortalAgencyOwner,
  removePortalAgencyUser,
  resendPortalAgencyInvite,
} from "@/actions/portal-agency-users";
import type { AgencyUserRow } from "@/lib/agencies/invites";
import { teamStatusView } from "@/lib/portal/team-status";
import { cn } from "@/lib/utils";

const TONE: Record<"ok" | "pending" | "muted", string> = {
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  muted: "bg-muted text-muted-foreground",
};

function formatDate(d: Date | string | null): string {
  return d ? new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "Never";
}

export function AgencyTeamTab({ rows, readOnly }: { rows: AgencyUserRow[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<{ url: string; userId: string | null; email: string } | null>(null);
  const [removing, setRemoving] = useState<AgencyUserRow | null>(null);

  function run<T extends { ok: boolean; error?: string }>(fn: () => Promise<T>, done: (r: T) => void) {
    startTransition(async () => {
      try {
        const r = await fn();
        if (!r.ok) toast.error(r.error ?? "Please try again.");
        done(r);
        router.refresh();
      } catch {
        toast.error("Please try again.");
      }
    });
  }

  function invite(e: React.FormEvent) {
    e.preventDefault();
    run(
      () => invitePortalAgencyUser({ name, email }),
      (r) => {
        if (r.ok) {
          setLink({ url: r.url, userId: r.userId ?? null, email });
          setName("");
          setEmail("");
        }
      },
    );
  }

  function showLink(row: AgencyUserRow) {
    run(
      () => resendPortalAgencyInvite(row.id),
      (r) => {
        if (r.ok) setLink({ url: r.url, userId: row.id, email: row.email });
      },
    );
  }

  function emailLink(userId: string, address: string) {
    run(
      () => emailPortalAgencyInvite(userId),
      (r) => {
        if (r.ok) {
          toast.success("Invite emailed.");
          setLink({ url: r.url, userId, email: address });
        } else if (r.url) {
          // The send failed after the old link was replaced: show the new one.
          setLink({ url: r.url, userId, email: address });
        }
      },
    );
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.");
    }
  }

    const linkUserId = link?.userId ?? null;

  return (
    <div className="space-y-6">
      {!readOnly && (
        <form onSubmit={invite} className="rounded-xl border border-border bg-card p-4">
          <h2 className="mb-1 text-sm font-semibold text-foreground">Invite someone</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            {rows.some((r) => r.owner && r.status !== "REMOVED")
              ? "They join as staff. Owner and staff can do the same things."
              : "This agency has no owner yet, so the person you invite becomes the owner."}
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="team-name">Name</Label>
              <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="team-email">Email</Label>
              <Input id="team-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <Button type="submit" disabled={pending}>
              Invite
            </Button>
          </div>
        </form>
      )}

      {link && !readOnly && (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-foreground">
            Invite link for {link.email}. It works once and lasts 7 days. Copy it now; it is shown only this once.
          </p>
          <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => copy(link.url)}>
              Copy link
            </Button>
            {linkUserId && (
              <Button type="button" variant="outline" disabled={pending} onClick={() => emailLink(linkUserId, link.email)}>
                Email invite
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={() => setLink(null)}>
              Done
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Emailing sends a new link and replaces this one.</p>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Name</th>
              <th className="px-4 py-2.5 font-medium">Email</th>
              <th className="px-4 py-2.5 font-medium">Role</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Last sign-in</th>
              {!readOnly && <th className="px-4 py-2.5" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const status = teamStatusView(row);
              return (
                <tr key={row.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-foreground">{row.name || "-"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{row.email}</td>
                  <td className="px-4 py-3 text-foreground">{row.owner ? "Owner" : "Staff"}</td>
                  <td className="px-4 py-3">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", TONE[status.tone])}>{status.label}</span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{formatDate(row.lastSignInAt)}</td>
                  {!readOnly && (
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {row.status !== "ACTIVE" && (
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => showLink(row)}>
                            {row.status === "INVITED" ? "Resend" : "Invite again"}
                          </Button>
                        )}
                        {row.openInviteId && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => run(() => cancelPortalAgencyInvite(row.openInviteId!), () => {})}
                          >
                            Cancel
                          </Button>
                        )}
                        {!row.owner && row.status !== "REMOVED" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() =>
                              run(
                                () => makePortalAgencyOwner(row.id),
                                (r) => r.ok && toast.success(`${row.name || row.email} is now the owner.`),
                              )
                            }
                          >
                            Make owner
                          </Button>
                        )}
                        {row.status === "ACTIVE" && (
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => setRemoving(row)}>
                            Remove
                          </Button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  No one yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name || removing?.email}?</AlertDialogTitle>
            <AlertDialogDescription>They lose access to your portal right away. You can invite them again later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const row = removing;
                setRemoving(null);
                if (row) run(() => removePortalAgencyUser(row.id), (r) => r.ok && toast.success("Removed."));
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
