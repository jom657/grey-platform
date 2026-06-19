"use client";

import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Check, X, ExternalLink, RotateCcw, Trash2, FileText, MessageSquareWarning, Clock } from "lucide-react";
import { decideApprovalItem, resubmitItem, removeLinkItem } from "@/actions/approvals";
import { StatusBadge } from "./approval-ui";
import { cn } from "@/lib/utils";
import type { MergedDriveItem } from "@/lib/approvals/merge";

export function ItemCard({
  boardId, boardType, item, canDecide, canManage, onChanged, layout = "card", index = 0, highlighted = false,
}: {
  boardId: string;
  boardType: "DRIVE" | "WEBSITE";
  item: MergedDriveItem;
  canDecide: boolean;
  canManage: boolean;
  onChanged: () => void;
  layout?: "card" | "list";
  index?: number;
  highlighted?: boolean;
}) {
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const domId = `approval-item-${item.itemId ?? item.driveFileId}`;
  useEffect(() => {
    if (highlighted) {
      document.getElementById(domId)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlighted, domId]);

  const highlightRing = highlighted ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : "";
  const ext = (item.label.split(".").pop() || "FILE").toUpperCase().slice(0, 4);
  const hasThumb = boardType === "DRIVE" && !!item.thumbnailLink && !imgError;
  const hasActions =
    (canDecide && item.status === "PENDING") ||
    (canManage && item.status === "CHANGES_REQUESTED" && !!item.itemId) ||
    (canManage && boardType === "WEBSITE" && !!item.itemId);

  async function decide(decision: "APPROVED" | "CHANGES_REQUESTED") {
    setBusy(true); setErr(null);
    const res = await decideApprovalItem({
      itemId: item.itemId ?? undefined,
      boardId: item.itemId ? undefined : boardId,
      driveFileId: item.itemId ? undefined : item.driveFileId,
      label: item.label,
      decision,
      reason: decision === "CHANGES_REQUESTED" ? reason.trim() : undefined,
    });
    setBusy(false);
    if (res.error) { setErr(res.error); return; }
    setReasonOpen(false); setReason(""); onChanged();
  }

  // ── Reusable bits ──────────────────────────────────────────────
  const thumbInner = hasThumb ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.thumbnailLink as string}
      alt=""
      onError={() => setImgError(true)}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
    />
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted-foreground/70">
      <FileText className="h-7 w-7" />
      <span className="text-[10px] font-semibold tracking-widest">{ext}</span>
    </div>
  );

  const viewLink = item.webViewLink ? (
    <a href={item.webViewLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary transition-colors hover:text-primary/80">
      <ExternalLink className="h-3 w-3" /> {boardType === "DRIVE" ? "View in Drive" : "Open site"}
    </a>
  ) : null;

  const meta =
    item.status !== "PENDING" && item.decidedByName ? (
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        {item.decidedByName}
        {item.decidedAt && <>· {formatDistanceToNow(new Date(item.decidedAt), { addSuffix: true })}</>}
      </span>
    ) : item.status === "PENDING" && canManage && !canDecide ? (
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <Clock className="h-3 w-3" /> Awaiting client review
      </span>
    ) : null;

  const reasonDisplay = item.status === "CHANGES_REQUESTED" && item.reason ? (
    <div className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:text-amber-300">
      <MessageSquareWarning className="mt-0.5 h-3 w-3 shrink-0" />
      <span className="min-w-0">{item.reason}</span>
    </div>
  ) : null;

  const controls = (
    <>
      {canDecide && item.status === "PENDING" && !reasonOpen && (
        <div className="flex gap-2 pt-1">
          <Button size="sm" className="h-8 flex-1 gap-1 bg-emerald-600 text-white hover:bg-emerald-600/90" disabled={busy} onClick={() => decide("APPROVED")}>
            <Check className="h-3.5 w-3.5" /> Approve
          </Button>
          <Button size="sm" variant="outline" className="h-8 flex-1 gap-1 border-amber-500/40 text-amber-600 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-400" onClick={() => setReasonOpen(true)}>
            <X className="h-3.5 w-3.5" /> Changes
          </Button>
        </div>
      )}
      {canDecide && reasonOpen && (
        <div className="space-y-2 pt-1">
          <Textarea rows={2} placeholder="What needs to change?" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <div className="flex gap-2">
            <Button size="sm" className="h-8 flex-1 bg-amber-600 text-white hover:bg-amber-600/90" disabled={busy || !reason.trim()} onClick={() => decide("CHANGES_REQUESTED")}>Send request</Button>
            <Button size="sm" variant="ghost" className="h-8" onClick={() => { setReasonOpen(false); setReason(""); }}>Cancel</Button>
          </div>
        </div>
      )}
      {canManage && item.status === "CHANGES_REQUESTED" && item.itemId && (
        <Button size="sm" variant="outline" className="mt-1 h-8 w-full gap-1" onClick={() => resubmitItem(item.itemId!).then(onChanged)}>
          <RotateCcw className="h-3.5 w-3.5" /> Re-submit
        </Button>
      )}
      {canManage && boardType === "WEBSITE" && item.itemId && (
        <Button size="sm" variant="ghost" className="mt-1 h-8 w-full gap-1 text-destructive hover:text-destructive" onClick={() => removeLinkItem(item.itemId!).then(onChanged)}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </>
  );

  // Compact, horizontally-laid-out controls for the list row's right anchor.
  const listControls = (
    <>
      {canDecide && item.status === "PENDING" && !reasonOpen && (
        <div className="flex items-center gap-2">
          <Button size="sm" className="h-8 gap-1 bg-emerald-600 text-white hover:bg-emerald-600/90" disabled={busy} onClick={() => decide("APPROVED")}>
            <Check className="h-3.5 w-3.5" /> Approve
          </Button>
          <Button size="sm" variant="outline" className="h-8 gap-1 border-amber-500/40 text-amber-600 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-400" onClick={() => setReasonOpen(true)}>
            <X className="h-3.5 w-3.5" /> Changes
          </Button>
        </div>
      )}
      {canDecide && reasonOpen && (
        <div className="w-72 space-y-2">
          <Textarea rows={2} placeholder="What needs to change?" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <div className="flex gap-2">
            <Button size="sm" className="h-8 flex-1 bg-amber-600 text-white hover:bg-amber-600/90" disabled={busy || !reason.trim()} onClick={() => decide("CHANGES_REQUESTED")}>Send request</Button>
            <Button size="sm" variant="ghost" className="h-8" onClick={() => { setReasonOpen(false); setReason(""); }}>Cancel</Button>
          </div>
        </div>
      )}
      {canManage && item.status === "CHANGES_REQUESTED" && item.itemId && (
        <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => resubmitItem(item.itemId!).then(onChanged)}>
          <RotateCcw className="h-3.5 w-3.5" /> Re-submit
        </Button>
      )}
      {canManage && boardType === "WEBSITE" && item.itemId && (
        <Button size="sm" variant="ghost" className="h-8 gap-1 text-destructive hover:text-destructive" onClick={() => removeLinkItem(item.itemId!).then(onChanged)}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </>
  );

  // When the row has no action for the current viewer, anchor its right edge
  // with a static state pill so the layout stays balanced (matches the mockup).
  const listRightZone = hasActions ? (
    listControls
  ) : item.status === "APPROVED" ? (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/20 dark:text-emerald-400">
      <Check className="h-3.5 w-3.5" /> Approved
    </span>
  ) : item.status === "CHANGES_REQUESTED" ? (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-600 ring-1 ring-inset ring-amber-500/20 dark:text-amber-400">
      <MessageSquareWarning className="h-3.5 w-3.5" /> Changes requested
    </span>
  ) : null;

  const enter = "animate-in fade-in-50 slide-in-from-bottom-2";
  const delay = { animationDelay: `${Math.min(index, 10) * 40}ms`, animationFillMode: "backwards" as const };

  // Per-status accents so status reads at a glance — a left bar on list rows,
  // a full colored border on cards.
  const listAccent =
    item.status === "APPROVED"
      ? "border-l-[3px] border-l-emerald-500/70"
      : item.status === "CHANGES_REQUESTED"
        ? "border-l-[3px] border-l-amber-500/70"
        : "border-l-[3px] border-l-primary/45";
  const cardAccent =
    item.status === "APPROVED"
      ? "border-emerald-500/40 hover:border-emerald-500/60 hover:shadow-emerald-500/5"
      : item.status === "CHANGES_REQUESTED"
        ? "border-amber-500/40 hover:border-amber-500/60 hover:shadow-amber-500/5"
        : "border-border/60 hover:border-primary/30 hover:shadow-primary/5";

  // ── List layout (separated, self-contained row-cards) ──────────
  if (layout === "list") {
    return (
      <div
        id={domId}
        className={cn(
          "group flex items-center gap-4 rounded-xl border border-border/60 bg-card/40 px-4 py-3 shadow-xs transition-all hover:border-primary/30 hover:bg-card/60",
          listAccent,
          highlighted && "border-primary/50 ring-1 ring-inset ring-primary/30",
          enter,
        )}
        style={delay}
      >
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-muted/50 to-muted/20 ring-1 ring-inset ring-border/50">
          {thumbInner}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold">{item.label}</p>
            <StatusBadge status={item.status} short />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {viewLink}
            {reasonDisplay && <div className="min-w-0 max-w-xl">{reasonDisplay}</div>}
            {meta}
          </div>
        </div>
        {listRightZone && <div className="flex shrink-0 items-center">{listRightZone}</div>}
      </div>
    );
  }

  // ── Card layout ────────────────────────────────────────────────
  return (
    <Card id={domId} className={cn("group flex flex-col overflow-hidden p-0 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg", cardAccent, enter, highlightRing)} style={delay}>
      <div className="relative aspect-[5/3] overflow-hidden bg-gradient-to-br from-muted/50 to-muted/20">
        {thumbInner}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/40 via-transparent to-transparent opacity-60" />
        <div className="absolute right-2 top-2">
          <StatusBadge status={item.status} short />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <p className="min-w-0 truncate text-sm font-semibold" title={item.label}>{item.label}</p>
        {viewLink}
        <div className="mt-auto flex flex-col gap-2 pt-1">
          {item.status === "APPROVED" && (
            <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/20 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5 shrink-0" /> Approved by client
            </div>
          )}
          {reasonDisplay}
          {item.status === "PENDING" && canManage && !canDecide && (
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3" /> Awaiting client review
            </div>
          )}
          {controls}
        </div>
      </div>
    </Card>
  );
}
