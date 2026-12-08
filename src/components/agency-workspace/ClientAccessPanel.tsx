"use client";

// The agency's Access panel for one client (spec "The agency side"): the client's secret access
// link (copy, email, replace), one row per access item with its state and the address the client
// is asked to add, and the agency's Turn off / on and Reset. Initial data comes from the page; the
// buttons call the team or portal actions (`scope`). readOnly (team MEMBER) hides
// every write.
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Copy, KeyRound, Mail, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import {
  getPortalAccessPanel,
  getTeamAccessPanel,
  portalEmailAccessLink,
  portalNewAccessLink,
  portalResetAccessItem,
  portalSetAccessItemOff,
  teamEmailAccessLink,
  teamNewAccessLink,
  teamResetAccessItem,
  teamSetAccessItemOff,
  type AccessPanel,
  type AccessPanelItem,
} from "@/actions/client-access";
import { formatManagerId, type AccessItemKey, type AccessState } from "@/lib/client-access/types";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

const STATE: Record<AccessState, { label: string; className: string }> = {
  DONE: { label: "Done", className: "bg-[var(--good-soft)] text-good" },
  WAITING: { label: "Waiting on client", className: "bg-muted text-muted-foreground" },
  NEEDS_PICK: { label: "Pick property", className: "bg-[var(--warn-soft)] text-warn" },
  INVITE_PENDING: { label: "Invite to accept", className: "bg-[var(--warn-soft)] text-warn" },
  PROBLEM: { label: "Problem", className: "bg-[var(--bad-soft)] text-bad" },
  SKIPPED: { label: "Client doesn't use", className: "bg-muted text-muted-foreground" },
  OFF: { label: "Off", className: "bg-muted text-muted-foreground" },
};
const RESETTABLE: AccessState[] = ["DONE", "NEEDS_PICK", "INVITE_PENDING", "PROBLEM"];

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

type Confirm = { kind: "new-link" } | { kind: "reset"; item: AccessItemKey; title: string } | null;

export function ClientAccessPanel({
  clientAccountId,
  agencyId,
  panel: initial,
  scope,
  readOnly,
  readOnlyNote = TEAM_READ_ONLY,
  unavailableNote,
  loginHref,
}: {
  clientAccountId: string;
  /** Required for scope "team" (the team actions take the agency id). */
  agencyId?: string;
  /** Null when the page couldn't load it (`unavailableNote` says why). */
  panel: AccessPanel | null;
  scope: "team" | "portal";
  readOnly: boolean;
  readOnlyNote?: string;
  unavailableNote?: string;
  /** Where the agency connects its reporting login (a waiting row links there); none = plain text. */
  loginHref?: string;
}) {
  const [panel, setPanel] = useState<AccessPanel | null>(initial);
  const [emailResult, setEmailResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [pending, start] = useTransition();
  const team = scope === "team";
  const aid = agencyId ?? "";

  if (!panel) {
    return (
      <section id="access" className="scroll-mt-6 rounded-2xl border border-border bg-card p-5">
        <Header />
        <p className="mt-2 text-sm text-muted-foreground">{unavailableNote ?? "Client access isn't available right now."}</p>
      </section>
    );
  }

  function refresh() {
    start(async () => {
      const r = team ? await getTeamAccessPanel(aid, clientAccountId, true) : await getPortalAccessPanel(clientAccountId, true);
      if (r.ok) {
        setPanel(r.panel);
        toast.success("Checked again");
      } else toast.error(r.error);
    });
  }

  async function copy() {
    if (!panel?.link) return;
    try {
      await navigator.clipboard.writeText(panel.link.url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  function email() {
    setEmailResult(null);
    start(async () => {
      const r = team ? await teamEmailAccessLink(aid, clientAccountId) : await portalEmailAccessLink(clientAccountId);
      setEmailResult(r.ok ? { ok: true, text: r.sentTo ? `Sent to ${r.sentTo}` : "Sent" } : { ok: false, text: r.error });
    });
  }

  function newLink() {
    start(async () => {
      const r = team ? await teamNewAccessLink(aid, clientAccountId) : await portalNewAccessLink(clientAccountId);
      if (r.ok) {
        setPanel((p) => (p ? { ...p, link: r.link } : p));
        setEmailResult(null);
        toast.success("New link made. The old link no longer works.");
      } else toast.error(r.error);
    });
  }

  function setOff(item: AccessItemKey, off: boolean) {
    start(async () => {
      const r = team ? await teamSetAccessItemOff(aid, clientAccountId, item, off) : await portalSetAccessItemOff(clientAccountId, item, off);
      if (r.ok) setPanel(r.panel);
      else toast.error(r.error);
    });
  }

  function reset(item: AccessItemKey) {
    start(async () => {
      const r = team ? await teamResetAccessItem(aid, clientAccountId, item) : await portalResetAccessItem(clientAccountId, item);
      if (r.ok) setPanel(r.panel);
      else toast.error(r.error);
    });
  }

  const { link, items, summary, contactEmail } = panel;

  return (
    <section id="access" className="scroll-mt-6 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Header />
          <p className="mt-1 text-sm text-muted-foreground">
            {summary.offered === 0
              ? "Nothing to ask this client for yet."
              : `${summary.done} of ${summary.offered} done. The client follows the link to give your team access.`}
          </p>
        </div>
        {!readOnly && (
          <Button variant="outline" size="sm" onClick={refresh} disabled={pending}>
            <RefreshCw className={cn("h-3.5 w-3.5", pending && "animate-spin")} />
            Refresh
          </Button>
        )}
      </div>

      <div className="mt-4 rounded-xl border border-border bg-muted/40 p-3">
        {link ? (
          <>
            <p className="break-all font-mono text-xs text-foreground">{link.url}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Made {fmt(link.createdAt)} · {link.lastOpenedAt ? `Last opened ${fmt(link.lastOpenedAt)}` : "Not opened yet"}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{readOnly ? "No access link yet." : "No access link yet. Make one to send it."}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {link && (
            <Button variant="outline" size="sm" onClick={copy}>
              <Copy className="h-3.5 w-3.5" />
              Copy link
            </Button>
          )}
          {!readOnly && link && (
            <Button
              variant="outline"
              size="sm"
              onClick={email}
              disabled={pending || !contactEmail}
              title={contactEmail ? `Email the link to ${contactEmail}` : "Add a contact email for this client first"}
            >
              <Mail className="h-3.5 w-3.5" />
              Email link
            </Button>
          )}
          {!readOnly && (
            <Button variant="outline" size="sm" onClick={() => (link ? setConfirm({ kind: "new-link" }) : newLink())} disabled={pending}>
              <RotateCcw className="h-3.5 w-3.5" />
              New link
            </Button>
          )}
        </div>
        {!readOnly && link && !contactEmail && (
          <p className="mt-2 text-xs text-muted-foreground">This client has no contact email, so copy the link and send it yourself.</p>
        )}
        <p aria-live="polite" className={cn("mt-2 text-xs", !emailResult && "hidden", emailResult?.ok ? "text-good" : "text-destructive")}>
          {emailResult?.text}
        </p>
        {readOnly && <p className="mt-2 text-xs text-muted-foreground">{readOnlyNote}</p>}
      </div>

      <ul className="mt-4 divide-y divide-border">
        {items.length === 0 && <li className="py-3 text-sm text-muted-foreground">No access items for this agency&apos;s services.</li>}
        {items.map((i) => (
          <Row
            key={i.item}
            item={i}
            readOnly={readOnly}
            pending={pending}
            loginHref={loginHref}
            onToggle={() => setOff(i.item, !(i.state === "OFF" || i.state === "SKIPPED"))}
            onReset={() => setConfirm({ kind: "reset", item: i.item, title: i.title })}
          />
        ))}
      </ul>

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "reset" ? `Reset ${confirm.title}?` : "Make a new link?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "reset"
                ? "The client will be asked to do this step again. Linked data sources stay linked."
                : "The old link will stop working."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm?.kind === "reset") reset(confirm.item);
                else if (confirm?.kind === "new-link") newLink();
                setConfirm(null);
              }}
            >
              {confirm?.kind === "reset" ? "Reset" : "Make new link"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Header() {
  return (
    <div className="flex items-center gap-2.5">
      <KeyRound className="h-4 w-4 text-muted-foreground" />
      <h2 className="text-lg font-semibold text-foreground">Client access</h2>
    </div>
  );
}

function Row({
  item,
  readOnly,
  pending,
  loginHref,
  onToggle,
  onReset,
}: {
  item: AccessPanelItem;
  readOnly: boolean;
  pending: boolean;
  loginHref?: string;
  onToggle: () => void;
  onReset: () => void;
}) {
  const s = STATE[item.state];
  const off = item.state === "OFF" || item.state === "SKIPPED";
  const t = item.target;
  // A row waiting on a login links to where the agency connects it (reporting login, Ads manager).
  const loginHint = t.kind === "waiting" && /login|manager/i.test(t.agencyReason);
  let address: ReactNode;
  if (t.kind === "email") address = <span className="break-all text-foreground">{t.email}</span>;
  else if (t.kind === "manager") address = <span className="text-foreground">Manager ID {formatManagerId(t.managerCustomerId)}</span>;
  else if (loginHint && loginHref)
    address = (
      <Link href={loginHref} className="font-medium text-primary hover:underline">
        {item.agencyHint}
      </Link>
    );
  else address = <span className="text-muted-foreground">{item.agencyHint}</span>;
  const detail = t.kind !== "waiting" ? item.detail : item.detail && item.detail !== item.agencyHint ? item.detail : null;

  return (
    <li className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{item.title}</span>
          <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", s.className)}>{s.label}</span>
        </div>
        <p className="mt-0.5 text-xs">{address}</p>
        {item.adsCustomerId && <p className="mt-0.5 text-xs text-muted-foreground">Client&apos;s Ads ID {formatManagerId(item.adsCustomerId)}</p>}
        {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
      </div>
      {!readOnly && (
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={onToggle} disabled={pending}>
            {off ? "Turn on" : "Turn off"}
          </Button>
          {RESETTABLE.includes(item.state) && (
            <Button variant="outline" size="sm" onClick={onReset} disabled={pending}>
              Reset
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
