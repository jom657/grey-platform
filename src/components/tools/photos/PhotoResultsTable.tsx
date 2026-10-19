"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { Check, Download, Images, LayoutGrid, Loader2, Rows3 } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { listPhotoCandidates, approvePhotos, rejectPhoto, retryPhoto, restorePhoto, updatePhoto } from "@/actions/photos";
import { FILTERS, STATUS, USAGE, inFilter, usageOf, viewUrl, type Filter, type PhotoHandlers, type TextField, type UsageKey } from "./photo-shared";
import { PhotoTableView } from "./PhotoTableView";
import { PhotoGridView } from "./PhotoGridView";
import { PhotoPreviewDialog } from "./PhotoPreviewDialog";
import { ApproveAnywayDialog } from "./ApproveAnywayDialog";

type View = "table" | "grid";
const VIEW_KEY = "photos-results-view";

function readView(): View {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "table";
  } catch {
    return "table";
  }
}

/* Photo Optimization results for one client: table or grid, a large preview,
   approve / reject / retry / restore, usage + notes, CSV. Shown on Tools → Photos. */
export function PhotoResultsTable({ clientId, enrolled, reloadKey }: { clientId: string; enrolled: boolean; reloadKey: number }) {
  const [rows, setRows] = useState<PhotoCandidate[] | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [view, setView] = useState<View>(readView);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [overrideFor, setOverrideFor] = useState<PhotoCandidate | null>(null);
  const [busy, startBusy] = useTransition();
  const isMobile = useIsMobile();
  const shownView: View = isMobile ? "grid" : view;

  const reload = useCallback(async () => {
    setRows(await listPhotoCandidates(clientId));
    setSelected(new Set());
  }, [clientId]);

  useEffect(() => {
    let live = true;
    listPhotoCandidates(clientId).then((r) => {
      if (live) setRows(r);
    });
    return () => {
      live = false;
    };
  }, [clientId, reloadKey]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { pending: 0, published: 0, held: 0, rejected: 0, all: 0 };
    for (const r of rows ?? []) for (const [f] of FILTERS) if (inFilter(r, f)) c[f] += 1;
    return c;
  }, [rows]);
  const shown = useMemo(() => (rows ?? []).filter((r) => inFilter(r, filter)), [rows, filter]);
  // After an approve/reject the photo may leave the list; the same index then
  // points at the next one, so the preview keeps moving through the batch.
  const previewAt = previewIndex == null || shown.length === 0 ? null : Math.min(previewIndex, shown.length - 1);

  function changeView(v: View) {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* per-viewer convenience only */
    }
  }

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startBusy(async () => {
      const res = await fn();
      if (res.ok) toast.success(success);
      else toast.error(res.error ?? "Something went wrong");
      await reload();
    });
  }

  const handlers: PhotoHandlers = {
    busy,
    approve(ids) {
      startBusy(async () => {
        const res = await approvePhotos(ids);
        const bad = res.results.filter((r) => r.status !== "PUBLISHED");
        if (bad.length) toast.warning(`${ids.length - bad.length} published, ${bad.length} need attention`);
        else toast.success(ids.length === 1 ? "Published to GBP" : `${ids.length} photos published`);
        await reload();
      });
    },
    reject: (id) => act(() => rejectPhoto(id), "Photo rejected"),
    retry: (id) => act(() => retryPhoto(id), "Retried"),
    restore: (id) => act(() => restorePhoto(id), "Restored for the next run"),
    approveAnyway: (c) => setOverrideFor(c),
    setUsage(r: PhotoCandidate, key: UsageKey, value: boolean) {
      const usage = { ...usageOf(r), [key]: value };
      setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, usage } : x)) ?? null);
      updatePhoto(r.id, { usage: { [key]: value } }).then((res) => {
        if (!res.ok) toast.error(res.error);
      });
    },
    saveText(r: PhotoCandidate, field: TextField, value: string) {
      if (value === (r[field] ?? "")) return;
      updatePhoto(r.id, { [field]: value }).then((res) => {
        if (!res.ok) toast.error(res.error);
        else setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, [field]: value } : x)) ?? null);
      });
    },
    preview(id) {
      const i = shown.findIndex((x) => x.id === id);
      if (i >= 0) setPreviewIndex(i);
    },
  };

  function exportCsv() {
    const head = ["#", "File Name", "Image Link", "Service", "Location", "Alt Text", "Caption", "Keywords", "Date Added", "Status",
      "Website/Gallery", "GBP Post", ...USAGE.map(([, l]) => l), "Notes/URL Where Used"];
    const lines = shown.map((r, i) => {
      const u = usageOf(r);
      return [i + 1, r.filename ?? r.sourceName ?? "", viewUrl(r), r.service ?? "", r.city ? `${r.city}, ${r.state}` : "",
        r.altText ?? "", r.caption ?? "", r.keywords ?? "", format(new Date(r.createdAt), "yyyy-MM-dd"), STATUS[r.status]?.[0] ?? r.status,
        r.wpMediaId ? "TRUE" : "FALSE", r.gbpMediaName ? "TRUE" : "FALSE", ...USAGE.map(([k]) => (u[k] ? "TRUE" : "FALSE")), r.notes ?? ""];
    });
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `photos-${filter}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!rows) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const selectable = filter === "pending";
  const allSelected = shown.length > 0 && selected.size === shown.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map(([f, label]) => (
            <button
              key={f}
              onClick={() => {
                setFilter(f);
                setSelected(new Set());
                setPreviewIndex(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}
            >
              {label} <span className="tabular-nums opacity-70">{counts[f]}</span>
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {selectable && shownView === "grid" && shown.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-muted-foreground">
              <Checkbox checked={allSelected} onCheckedChange={(v) => setSelected(v ? new Set(shown.map((r) => r.id)) : new Set())} />
              Select all
            </label>
          )}
          {selectable && selected.size > 0 && (
            <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={busy} onClick={() => handlers.approve([...selected])}>
              <Check className="h-3.5 w-3.5" />
              Approve {selected.size}
            </Button>
          )}
          {!isMobile && (
            <div role="group" aria-label="Layout" className="inline-flex rounded-lg p-0.5 ring-1 ring-inset ring-border/60">
              {([["table", "Table", Rows3], ["grid", "Grid", LayoutGrid]] as const).map(([v, label, Icon]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => changeView(v)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${view === v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          )}
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={exportCsv} disabled={shown.length === 0}>
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
            <Images className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">{filter === "pending" ? "Nothing waiting for approval" : "No photos here yet"}</p>
          <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">
            {enrolled ? "New picks appear after the next run. Use Run now above to test it." : "Turn the photo automation on for this client to start."}
          </p>
        </div>
      ) : shownView === "grid" ? (
        <PhotoGridView rows={shown} selectable={selectable} selected={selected} onSelect={setSelected} h={handlers} />
      ) : (
        <PhotoTableView rows={shown} selectable={selectable} selected={selected} onSelect={setSelected} h={handlers} />
      )}

      <ApproveAnywayDialog
        key={overrideFor?.id ?? "none"}
        photo={overrideFor}
        clientId={clientId}
        onClose={() => setOverrideFor(null)}
        onDone={() => {
          setOverrideFor(null);
          setPreviewIndex(null);
          void reload();
        }}
      />

      <PhotoPreviewDialog rows={shown} index={previewAt} onIndex={setPreviewIndex} onClose={() => setPreviewIndex(null)} h={handlers} />
    </div>
  );
}
