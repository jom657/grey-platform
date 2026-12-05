"use client";

// Secret report links for a client. The URL is shown once, right after it is made (the server
// keeps only a hash), so the panel holds it in state and never reloads it. Preview is read-only.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createReportLink, revokeReportLink } from "@/actions/agency-workspace";

export type ReportLinkRow = { id: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; expired: boolean };

const PREVIEW_NOTE = "Preview is read-only";
const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

export function ReportLinkPanel({
  clientAccountId,
  links,
  readOnly,
  readOnlyNote = PREVIEW_NOTE,
  scope = "portal",
}: {
  clientAccountId: string;
  links: ReportLinkRow[];
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const [days, setDays] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function create() {
    setError(null);
    const trimmed = days.trim();
    let expiresInDays: number | undefined;
    if (trimmed) {
      expiresInDays = Number(trimmed);
      if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
        setError("Expiry must be a whole number of days from 1 to 365.");
        return;
      }
    }
    start(async () => {
      try {
        const out = await createReportLink(clientAccountId, expiresInDays, scope);
        setFresh(out.url);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't create the link.");
      }
    });
  }

  function revoke(id: string) {
    start(async () => {
      try {
        await revokeReportLink(id, scope);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't revoke the link.");
      }
    });
  }

  async function copy() {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  const isOld = (l: ReportLinkRow) => !!l.revokedAt || l.expired;
  const active = links.filter((l) => !isOld(l));
  const old = links.filter(isOld);

  function row(l: ReportLinkRow) {
    const expired = l.expired;
    const state = l.revokedAt ? `Revoked ${fmt(l.revokedAt)}` : expired ? `Expired ${fmt(l.expiresAt!)}` : l.expiresAt ? `Active until ${fmt(l.expiresAt)}` : "Active, no expiry";
    return (
      <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
        <div>
          <p className="text-foreground">Created {fmt(l.createdAt)}</p>
          <p className="text-xs text-muted-foreground">{state}</p>
        </div>
        {!l.revokedAt && !expired && (
          <Button variant="outline" size="sm" className="min-h-[44px]" onClick={() => revoke(l.id)} disabled={readOnly || pending} title={readOnly ? readOnlyNote : undefined}>
            Revoke
          </Button>
        )}
      </li>
    );
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Link2 className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Report link</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Anyone with the link can view this client&apos;s report. The link is shown once, so copy it now.</p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`expiry-${clientAccountId}`}>Expires after (days, optional)</Label>
          <Input id={`expiry-${clientAccountId}`} inputMode="numeric" className="w-48" placeholder="Never" value={days} onChange={(e) => setDays(e.target.value)} disabled={readOnly || pending} />
        </div>
        <Button onClick={create} disabled={readOnly || pending}>
          Create report link
        </Button>
        {readOnly && <span className="text-xs text-muted-foreground">{readOnlyNote}</span>}
      </div>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

      {fresh && (
        <div className="mt-4 rounded-xl border border-border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">Copy this link now. It won&apos;t be shown again.</p>
          <div className="mt-2 flex gap-2">
            <Input readOnly value={fresh} onFocus={(e) => e.currentTarget.select()} aria-label="New report link" />
            <Button variant="outline" onClick={copy}>
              Copy
            </Button>
          </div>
        </div>
      )}

      <ul className="mt-5 divide-y divide-border">
        {active.length === 0 && <li className="py-3 text-sm text-muted-foreground">{links.length === 0 ? "No report links yet." : "No active report links."}</li>}
        {active.map((l) => row(l))}
      </ul>
      {old.length > 0 && (
        <details className="mt-3">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm text-muted-foreground hover:text-foreground">
            Show {old.length} old {old.length === 1 ? "link" : "links"}
          </summary>
          <ul className="divide-y divide-border">{old.map((l) => row(l))}</ul>
        </details>
      )}
    </section>
  );
}
