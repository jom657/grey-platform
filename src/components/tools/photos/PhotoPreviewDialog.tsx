"use client";

import { useEffect } from "react";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PhotoTextCell } from "./PhotoTextCell";
import {
  imageUrl,
  issueOf,
  photoName,
  viewUrl,
  KeywordChips,
  PublishedTo,
  RowActions,
  StatusChip,
  UsageChips,
  type PhotoHandlers,
} from "./photo-shared";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * Large preview of one photo with every detail + actions. ← / → move through
 * the current list, A approves, R rejects (ignored while typing).
 */
export function PhotoPreviewDialog({
  rows,
  index,
  onIndex,
  onClose,
  h,
}: {
  rows: PhotoCandidate[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
  h: PhotoHandlers;
}) {
  const r = index != null ? rows[index] : undefined;
  const open = !!r;
  const hasPrev = index != null && index > 0;
  const hasNext = index != null && index < rows.length - 1;

  useEffect(() => {
    if (!open || index == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (e.key === "ArrowRight" && index < rows.length - 1) onIndex(index + 1);
      else if (r?.status === "PENDING_APPROVAL" && !h.busy && (e.key === "a" || e.key === "A")) h.approve([r.id]);
      else if (r?.status === "PENDING_APPROVAL" && !h.busy && (e.key === "r" || e.key === "R")) h.reject(r.id);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, rows.length, r, h, onIndex]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-6xl">
        {r && (
          <div className="grid lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="relative flex min-h-[260px] items-center justify-center bg-muted/60 lg:min-h-[70vh] lg:rounded-l-lg">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={r.id} src={imageUrl(r, 1600)} alt={r.altText ?? ""} className="max-h-[60vh] w-full object-contain lg:max-h-[86vh]" />
              {hasPrev && (
                <button
                  type="button"
                  onClick={() => onIndex(index! - 1)}
                  aria-label="Previous photo"
                  className="absolute left-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-background/85 shadow-md hover:bg-background"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}
              {hasNext && (
                <button
                  type="button"
                  onClick={() => onIndex(index! + 1)}
                  aria-label="Next photo"
                  className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-background/85 shadow-md hover:bg-background"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
              <span className="absolute bottom-3 left-3 rounded-full bg-background/85 px-2.5 py-1 text-[11px] tabular-nums shadow-sm">
                {index! + 1} / {rows.length}
              </span>
            </div>

            <div className="flex flex-col gap-4 p-5">
              <div className="space-y-1.5 pr-6">
                <div className="flex items-center gap-2">
                  <StatusChip c={r} />
                  <span className="text-[11px] tabular-nums text-muted-foreground">{format(new Date(r.createdAt), "MMM d, yyyy")}</span>
                </div>
                <DialogTitle className="break-all text-[14px] font-semibold leading-snug">{photoName(r)}</DialogTitle>
                <DialogDescription className="text-[12.5px]">
                  {r.service ?? "No service"} · {r.city ? `${r.city}, ${r.state}` : "No location"}
                </DialogDescription>
                <a href={viewUrl(r)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
                  Open in Drive <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              {issueOf(r) && (
                <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300 ring-1 ring-inset ring-rose-500/20">{issueOf(r)}</p>
              )}

              <Field label="Alt text">
                <PhotoTextCell label="Alt text" value={r.altText} editable={r.status === "PENDING_APPROVAL"} softLimit={125} onSave={(v) => h.saveText(r, "altText", v)} />
              </Field>
              <Field label="Caption">
                <PhotoTextCell label="Caption" value={r.caption} editable={r.status === "PENDING_APPROVAL"} onSave={(v) => h.saveText(r, "caption", v)} />
              </Field>
              <Field label="Keywords">
                <KeywordChips c={r} max={12} />
              </Field>
              <Field label="Published to">
                <PublishedTo c={r} />
              </Field>
              <Field label="Used in">
                <UsageChips c={r} onToggle={(k, v) => h.setUsage(r, k, v)} />
              </Field>
              <Field label="Notes / URL where used">
                <PhotoTextCell label="Notes / URL where used" value={r.notes} editable onSave={(v) => h.saveText(r, "notes", v)} />
              </Field>

              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
                <p className="hidden text-[11px] text-muted-foreground sm:block">
                  ← → to browse{r.status === "PENDING_APPROVAL" && " · A approve · R reject"}
                </p>
                <div className="ml-auto flex items-center gap-2">
                  <Button size="sm" variant="ghost" className="h-8" onClick={onClose}>
                    Close
                  </Button>
                  <RowActions c={r} h={h} labels />
                </div>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="text-[12.5px]">{children}</div>
    </div>
  );
}
