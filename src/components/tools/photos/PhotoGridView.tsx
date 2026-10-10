"use client";

import { Maximize2 } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Checkbox } from "@/components/ui/checkbox";
import { imageUrl, issueOf, photoName, PublishedTo, RowActions, StatusChip, UsageChips, type PhotoHandlers } from "./photo-shared";

/* Photo-first cards for visual review; also the layout used on phones. */
export function PhotoGridView({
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
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {rows.map((r) => {
        const issue = issueOf(r);
        const isSelected = selected.has(r.id);
        return (
          <article
            key={r.id}
            className={`flex flex-col overflow-hidden rounded-2xl border bg-card/60 transition-colors ${
              isSelected ? "border-emerald-500/50 ring-1 ring-emerald-500/30" : "border-border/60"
            }`}
          >
            <div className="relative">
              <button
                type="button"
                onClick={() => h.preview(r.id)}
                aria-label={`Preview ${photoName(r)}`}
                className="group/img block aspect-[4/3] w-full overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl(r, 640)} alt={r.altText ?? ""} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover/img:scale-[1.03]" />
                <span className="absolute right-2 bottom-2 grid h-7 w-7 place-items-center rounded-full bg-background/80 opacity-0 shadow-sm transition-opacity group-hover/img:opacity-100">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>
              <div className="pointer-events-none absolute left-2 top-2">
                <StatusChip c={r} />
              </div>
              {selectable && (
                <label className="absolute right-2 top-2 grid h-7 w-7 cursor-pointer place-items-center rounded-md bg-background/85 shadow-sm">
                  <Checkbox
                    aria-label={`Select ${photoName(r)}`}
                    checked={isSelected}
                    onCheckedChange={(v) => {
                      const n = new Set(selected);
                      if (v) n.add(r.id);
                      else n.delete(r.id);
                      onSelect(n);
                    }}
                  />
                </label>
              )}
            </div>

            <div className="flex flex-1 flex-col gap-2.5 p-3">
              <div>
                <p className="text-[12.5px] font-semibold">{r.service ?? "—"}</p>
                <p className="text-[11.5px] text-muted-foreground">{r.city ? `${r.city}, ${r.state}` : "—"}</p>
              </div>
              <p className={`text-[12.5px] leading-relaxed line-clamp-3 ${r.caption ? "" : "text-muted-foreground/70"}`}>
                {r.caption || "No caption"}
              </p>
              {issue && <p className="text-[11px] text-rose-600 dark:text-rose-300 line-clamp-2">{issue}</p>}
              <PublishedTo c={r} />
              <UsageChips c={r} onToggle={(k, v) => h.setUsage(r, k, v)} />
              <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                <button type="button" onClick={() => h.preview(r.id)} className="text-[12px] font-medium text-muted-foreground hover:text-foreground">
                  Details
                </button>
                <RowActions c={r} h={h} labels />
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
