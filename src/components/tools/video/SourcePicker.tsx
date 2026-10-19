"use client";

// The New video file picker: search, a kind filter, folder groups that select or
// clear as a whole (with a partly-selected state), and a size meter against the
// 4 GB source limit. Long names truncate; the panel never widens the dialog.
import { useMemo, useState } from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { AudioLines, Check, ChevronRight, Film, Folder, ImageIcon, Minus, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SourceFile, SourceKind } from "@/lib/video-editor/sources";
import { filterFiles, fmtBytes, folderState, groupByFolder, toggleAll, toggleFolder, type FolderState } from "./source-picker-utils";

const TOTAL_LIMIT = 4 * 1024 ** 3; // VIDEO_EDITOR_MAX_TOTAL_BYTES default
const COLLAPSE_OVER = 40;

const KIND: Record<SourceKind, { label: string; Icon: typeof Film; chip: string }> = {
  VIDEO: { label: "Video", Icon: Film, chip: "bg-violet-500/12 text-violet-600 ring-violet-500/20 dark:text-violet-400" },
  IMAGE: { label: "Image", Icon: ImageIcon, chip: "bg-sky-500/12 text-sky-600 ring-sky-500/20 dark:text-sky-400" },
  AUDIO: { label: "Audio", Icon: AudioLines, chip: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-400" },
};

function TriCheckbox({ state, onToggle, label }: { state: FolderState | boolean; onToggle: () => void; label: string }) {
  const checked = state === true || state === "all" ? true : state === "some" ? "indeterminate" : false;
  return (
    <CheckboxPrimitive.Root
      checked={checked}
      onCheckedChange={onToggle}
      aria-label={label}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border-2 border-foreground/40 shadow-xs outline-none transition-colors dark:border-foreground/50 dark:bg-input/30",
        "focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        "data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground"
      )}
    >
      <CheckboxPrimitive.Indicator>
        {checked === "indeterminate" ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3.5" />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function SourcePicker({
  files,
  skipped,
  selected,
  onChange,
}: {
  files: SourceFile[];
  skipped: { name: string; reason: string }[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SourceKind | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    files.length > COLLAPSE_OVER ? new Set(groupByFolder(files).filter((g) => g.folder).map((g) => g.folder)) : new Set()
  );

  const kindCounts = useMemo(() => {
    const c: Record<SourceKind, number> = { VIDEO: 0, IMAGE: 0, AUDIO: 0 };
    for (const f of files) c[f.kind]++;
    return c;
  }, [files]);
  const shown = useMemo(() => filterFiles(files, query, kind), [files, query, kind]);
  const groups = useMemo(() => groupByFolder(shown), [shown]);
  const multiGroup = groupByFolder(files).length > 1;
  const searching = !!query.trim();
  const selectedBytes = files.reduce((n, f) => (selected.has(f.driveFileId) ? n + f.sizeBytes : n), 0);
  const shownState = folderState(shown, selected);
  const pct = Math.min(100, (selectedBytes / TOTAL_LIMIT) * 100);

  const toggleCollapsed = (folder: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });

  return (
    <div className="min-w-0 overflow-hidden rounded-xl bg-muted/30 ring-1 ring-inset ring-border/60 dark:bg-card/40">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/50 p-2.5">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search file names"
            aria-label="Search file names"
            className="h-8 w-full rounded-lg bg-background/80 pl-8 pr-8 text-[13px] ring-1 ring-inset ring-border/70 outline-none placeholder:text-muted-foreground/80 focus-visible:ring-2 focus-visible:ring-primary/50 dark:bg-background/40 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-background/60 p-0.5 ring-1 ring-inset ring-border/50 dark:bg-background/30" role="group" aria-label="Filter by type">
          {([null, "VIDEO", "IMAGE", "AUDIO"] as const)
            .filter((k) => k === null || kindCounts[k] > 0)
            .map((k) => {
              const active = kind === k;
              return (
                <button
                  key={k ?? "all"}
                  type="button"
                  onClick={() => setKind(k)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
                    active ? "bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {k ? KIND[k].label : "All"}
                  <span className="tabular-nums text-muted-foreground">{k ? kindCounts[k] : files.length}</span>
                </button>
              );
            })}
        </div>
      </div>

      {/* Files */}
      <div className="max-h-[min(340px,42vh)] overflow-y-auto overscroll-contain">
        {groups.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] font-medium">No files match{query ? ` “${query.trim()}”` : " this filter"}</p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setKind(null);
              }}
              className="mt-1.5 text-[12px] text-primary hover:underline"
            >
              Show all files
            </button>
          </div>
        ) : (
          groups.map((g) => {
            const open = searching || !collapsed.has(g.folder);
            const state = folderState(g.files, selected);
            const nSel = g.files.filter((f) => selected.has(f.driveFileId)).length;
            const showHeader = multiGroup;
            return (
              <section key={g.folder || "_top"} className="border-b border-border/40 last:border-0">
                {showHeader && (
                  <div className="sticky top-0 z-[1] flex h-10 items-center gap-2.5 bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
                    <TriCheckbox
                      state={state}
                      onToggle={() => onChange(toggleFolder(g.files, selected))}
                      label={`Select every file in ${g.folder || "the main folder"}`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleCollapsed(g.folder)}
                      aria-expanded={open}
                      disabled={searching}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
                    >
                      <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} />
                      <Folder className="h-4 w-4 shrink-0 text-primary/80" />
                      <span className="truncate text-[13px] font-semibold" title={g.folder || "Main folder"}>
                        {g.folder || "Main folder"}
                      </span>
                      <span className="ml-auto shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
                        {nSel} of {g.files.length}
                      </span>
                    </button>
                  </div>
                )}
                {open && (
                  <ul>
                    {g.files.map((f) => {
                      const k = KIND[f.kind];
                      const on = selected.has(f.driveFileId);
                      return (
                        <li key={f.driveFileId}>
                          <label
                            className={cn(
                              "grid h-9 cursor-pointer grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2.5 pr-3 transition-colors hover:bg-foreground/[0.035]",
                              showHeader ? "pl-9" : "pl-3",
                              on && "bg-primary/[0.04]"
                            )}
                          >
                            <TriCheckbox state={on} onToggle={() => onChange(toggleAll([f], selected, !on))} label={`Select ${f.name}`} />
                            <span className={cn("flex h-6 w-6 items-center justify-center rounded-md ring-1 ring-inset", k.chip)} aria-hidden>
                              <k.Icon className="h-3.5 w-3.5" />
                            </span>
                            <span className="truncate text-[13px]" title={f.name}>
                              {f.name}
                            </span>
                            <span className="text-[11.5px] tabular-nums text-muted-foreground">{fmtBytes(f.sizeBytes)}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })
        )}
      </div>

      {/* Selection summary + size meter */}
      <div className="space-y-2 border-t border-border/50 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12.5px]">
            <span className="font-semibold tabular-nums">{selected.size}</span>
            <span className="text-muted-foreground"> of {files.length} files selected</span>
          </p>
          {shown.length > 0 && (
            <button
              type="button"
              onClick={() => onChange(toggleAll(shown, selected, shownState !== "all"))}
              className="rounded-md px-2 py-1 text-[12px] font-medium text-primary hover:bg-primary/10"
            >
              {shownState === "all" ? (searching || kind ? "Clear shown" : "Clear all") : searching || kind ? `Select ${shown.length} shown` : "Select all"}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.08]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Selected size against the 4 GB limit">
            <div className={cn("h-full rounded-full transition-[width] duration-300", pct >= 90 ? "bg-amber-500" : "bg-primary")} style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
            {fmtBytes(selectedBytes)} of 4 GB
          </span>
        </div>
        {skipped.length > 0 && (
          <details className="group text-[12px] text-muted-foreground">
            <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
              {skipped.length} file{skipped.length === 1 ? "" : "s"} can&apos;t be used
            </summary>
            <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto pl-4">
              {skipped.map((s, i) => (
                <li key={i} className="flex min-w-0 gap-2">
                  <span className="truncate" title={s.name}>
                    {s.name}
                  </span>
                  <span className="shrink-0">{s.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
