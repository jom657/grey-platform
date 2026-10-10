"use client";

import { format } from "date-fns";
import { Maximize2 } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Checkbox } from "@/components/ui/checkbox";
import { PhotoTextCell } from "./PhotoTextCell";
import {
  imageUrl,
  issueOf,
  photoName,
  KeywordChips,
  PublishedTo,
  RowActions,
  StatusChip,
  UsageChips,
  type PhotoHandlers,
} from "./photo-shared";

// Pinned columns need a solid background so scrolled cells don't show through.
const PIN = "sticky z-[1] bg-card group-hover:bg-[color-mix(in_oklch,var(--muted)_40%,var(--card))] transition-colors";

/* Desktop table: photo pinned left, actions pinned right, the rest scrolls. */
export function PhotoTableView({
  rows,
  selectable,
  selected,
  onSelect,
  h,
}: {
  rows: PhotoCandidate[];
  selectable: boolean;
  selected: Set<string>;
  onSelect: (next: Set<string>) => void;
  h: PhotoHandlers;
}) {
  const allSelected = rows.length > 0 && selected.size === rows.length;
  return (
    <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[72vh]">
      <table className="w-full min-w-[1320px] border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
            <th className="sticky left-0 top-0 z-[3] bg-card p-2.5 border-b border-border/60 min-w-[300px]">
              <div className="flex items-center gap-2.5">
                {selectable && (
                  <Checkbox
                    aria-label="Select all"
                    checked={allSelected}
                    onCheckedChange={(v) => onSelect(v ? new Set(rows.map((r) => r.id)) : new Set())}
                  />
                )}
                Photo
              </div>
            </th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[150px]">Service · location</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[240px]">Alt text</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[280px]">Caption</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[170px]">Keywords</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60">Status</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[150px]">Published to</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[230px]">Used in</th>
            <th className="sticky top-0 z-[2] bg-card p-2.5 border-b border-border/60 min-w-[220px]">Notes / URL</th>
            <th className="sticky right-0 top-0 z-[3] bg-card p-2.5 border-b border-l border-border/60 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const editable = r.status === "PENDING_APPROVAL";
            const issue = issueOf(r);
            return (
              <tr key={r.id} className="group align-top">
                <td className={`${PIN} left-0 p-2.5 border-b border-border/50`}>
                  <div className="flex items-start gap-2.5">
                    {selectable && (
                      <Checkbox
                        className="mt-1"
                        aria-label={`Select ${photoName(r)}`}
                        checked={selected.has(r.id)}
                        onCheckedChange={(v) => {
                          const n = new Set(selected);
                          if (v) n.add(r.id);
                          else n.delete(r.id);
                          onSelect(n);
                        }}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => h.preview(r.id)}
                      aria-label={`Preview ${photoName(r)}`}
                      className="group/thumb relative h-[60px] w-[80px] shrink-0 overflow-hidden rounded-lg bg-muted ring-1 ring-border/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageUrl(r, 240)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform group-hover/thumb:scale-105" />
                      <span className="absolute inset-0 grid place-items-center bg-background/40 opacity-0 transition-opacity group-hover/thumb:opacity-100">
                        <Maximize2 className="h-4 w-4 text-foreground" />
                      </span>
                    </button>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => h.preview(r.id)}
                        className="block max-w-[180px] truncate text-left font-medium hover:underline"
                        title={photoName(r)}
                      >
                        {photoName(r)}
                      </button>
                      <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{format(new Date(r.createdAt), "MMM d, yyyy")}</p>
                    </div>
                  </div>
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <p className="font-medium">{r.service ?? "—"}</p>
                  <p className="text-muted-foreground">{r.city ? `${r.city}, ${r.state}` : "—"}</p>
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <PhotoTextCell label="Alt text" value={r.altText} editable={editable} softLimit={125} onSave={(v) => h.saveText(r, "altText", v)} />
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <PhotoTextCell label="Caption" value={r.caption} editable={editable} onSave={(v) => h.saveText(r, "caption", v)} />
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <KeywordChips c={r} />
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <StatusChip c={r} />
                  {issue && (
                    <p className="mt-1 max-w-[170px] text-[11px] text-muted-foreground line-clamp-2" title={issue}>
                      {issue}
                    </p>
                  )}
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <PublishedTo c={r} />
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <UsageChips c={r} onToggle={(k, v) => h.setUsage(r, k, v)} />
                </td>
                <td className="p-2.5 border-b border-border/50 group-hover:bg-muted/40 transition-colors">
                  <PhotoTextCell label="Notes / URL where used" value={r.notes} editable onSave={(v) => h.saveText(r, "notes", v)} />
                </td>
                <td className={`${PIN} right-0 p-2.5 border-b border-l border-border/50`}>
                  <div className="flex justify-end">
                    <RowActions c={r} h={h} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
