"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Loader2, MapPin, Pause, Pencil, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { MAX_GRIDS_PER_CLIENT } from "@/lib/map-grids/constants";
import type { MapGridView } from "@/lib/map-grids/types";
import { MapGridHeatmap } from "./MapGridHeatmap";
import { MapGridSetupForm, type GbpPick, type LocateFn, type MapGridFormInput } from "./MapGridSetupForm";

type Result = { ok: true } | { ok: false; error: string };

/** The project and the portal each pass their own server actions, already bound to the project / client. */
export type MapGridActions = {
  load: () => Promise<MapGridView[] | null>;
  locate: LocateFn;
  save: (input: MapGridFormInput, gridId?: string) => Promise<{ ok: true; gridId: string } | { ok: false; error: string }>;
  setActive: (gridId: string, active: boolean) => Promise<Result>;
  remove: (gridId: string) => Promise<Result>;
  runNow: (gridId: string) => Promise<Result>;
};

const POLL_MS = 15_000;

function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The client's Map rank grids: one heatmap per grid, plus set-up / edit / pause / delete /
 * Run now when `canEdit`. Polls `actions.load` every 15 s while a scan runs.
 */
export function MapGridPanel({
  initialGrids,
  canEdit,
  gbpLocations,
  actions,
  competitorsNote,
  canRunNow = true,
}: {
  initialGrids: MapGridView[];
  canEdit: boolean;
  gbpLocations: GbpPick[];
  actions: MapGridActions;
  competitorsNote?: string;
  /** False hides the Run now button (the team hasn't switched it on for this agency). */
  canRunNow?: boolean;
}) {
  const [grids, setGrids] = useState(initialGrids);
  const [editing, setEditing] = useState<"new" | string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MapGridView | null>(null);

  const { load } = actions;
  const refresh = useCallback(async () => {
    try {
      const next = await load();
      if (next) setGrids(next);
    } catch {
      // Keep what's on screen; the next poll tries again.
    }
  }, [load]);

  const anyRunning = grids.some((g) => g.running);
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [anyRunning, refresh]);

  async function runNow(gridId: string) {
    setBusy(gridId);
    try {
      const r = await actions.runNow(gridId);
      if (r.ok) toast.success("Scan started");
      else toast.error(r.error);
      await refresh();
    } catch {
      toast.error("Couldn't start the scan. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function save(input: MapGridFormInput, runAfter: boolean): Promise<string | null> {
    const gridId = editing && editing !== "new" ? editing : undefined;
    const r = await actions.save(input, gridId);
    if (!r.ok) return r.error;
    setEditing(null);
    toast.success(gridId ? "Grid saved" : "Map rank grid set up");
    if (runAfter) await runNow(r.gridId);
    else await refresh();
    return null;
  }

  async function toggleActive(g: MapGridView) {
    setBusy(g.gridId);
    try {
      const r = await actions.setActive(g.gridId, !g.active);
      if (!r.ok) toast.error(r.error);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function remove(g: MapGridView) {
    setBusy(g.gridId);
    try {
      const r = await actions.remove(g.gridId);
      if (r.ok) toast.success("Grid deleted");
      else toast.error(r.error);
      await refresh();
    } finally {
      setBusy(null);
      setConfirmDelete(null);
    }
  }

  const canAdd = canEdit && grids.length < MAX_GRIDS_PER_CLIENT && editing === null;

  return (
    <Card className="!gap-0 !py-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[15px] font-semibold tracking-tight">
            <MapPin className="h-4 w-4 text-primary" aria-hidden />
            Map rank grid
          </h3>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Where the business shows in Google Maps across a grid of points around it.
          </p>
        </div>
        {canAdd && grids.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            Add grid
          </Button>
        )}
      </div>

      {editing === "new" && (
        <div className="border-b border-border/60 px-4 py-5 sm:px-5">
          <h4 className="mb-4 text-[14px] font-semibold">Set up a map rank grid</h4>
          <MapGridSetupForm
            gbpLocations={gbpLocations}
            locate={actions.locate}
            onSubmit={save}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {grids.length === 0 && editing === null && (
        <div className="flex flex-col items-center px-5 py-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <MapPin className="h-5 w-5" aria-hidden />
          </div>
          <p className="mt-3 text-[14px] font-semibold text-foreground">No map rank grid yet</p>
          <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
            {canEdit
              ? "Track where the business ranks in Google Maps across its area, scanned monthly, with a Before to compare against."
              : "The map rank grid will appear here after the first scan."}
          </p>
          {canEdit && (
            <Button className="mt-4" onClick={() => setEditing("new")}>
              Set up a map rank grid
            </Button>
          )}
        </div>
      )}

      {grids.map((g) => (
        <section key={g.gridId} className="border-b border-border/60 px-4 py-5 last:border-0 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h4 className="truncate text-[14px] font-semibold text-foreground">{g.label}</h4>
              <p className="truncate text-[12.5px] text-muted-foreground">
                {g.businessName}
                {g.address ? ` · ${g.address}` : ""}
              </p>
              <p className="mt-0.5 text-[12px] tabular-nums text-muted-foreground">
                {g.gridSize}×{g.gridSize} · {g.radiusMiles} mi ·{" "}
                {g.active ? (g.nextRunAt ? `next scan ${shortDay(g.nextRunAt)}` : "runs monthly") : "paused"}
              </p>
            </div>
            {canEdit && editing !== g.gridId && (
              <div className="flex flex-wrap items-center gap-1.5">
                {canRunNow && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!g.canRunNow || busy === g.gridId}
                    title={g.runNowBlockedReason ?? `Runs one scan now (≈ $${g.costPerScanUsd.toFixed(2)})`}
                    onClick={() => void runNow(g.gridId)}
                  >
                    {busy === g.gridId ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
                    Run now
                  </Button>
                )}
                <Button size="icon-sm" variant="ghost" aria-label="Edit grid" title="Edit" onClick={() => setEditing(g.gridId)}>
                  <Pencil aria-hidden />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={g.active ? "Pause grid" : "Resume grid"}
                  title={g.active ? "Pause" : "Resume"}
                  disabled={busy === g.gridId}
                  onClick={() => void toggleActive(g)}
                >
                  {g.active ? <Pause aria-hidden /> : <Play aria-hidden />}
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Delete grid"
                  title="Delete"
                  disabled={busy === g.gridId}
                  onClick={() => setConfirmDelete(g)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            )}
          </div>

          {canEdit && canRunNow && !g.canRunNow && g.runNowBlockedReason && !g.running && editing !== g.gridId && (
            <p className="mt-1 text-right text-[11.5px] text-muted-foreground">{g.runNowBlockedReason}</p>
          )}

          {g.running && (
            <p className="mt-3 flex items-center gap-2 rounded-xl bg-primary/10 px-3.5 py-2.5 text-[12.5px] text-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />
              Scanning… usually 2–4 minutes
            </p>
          )}
          {g.lastError && !g.running && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--bad-soft)] px-3.5 py-2.5 text-[12.5px] text-bad">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {g.lastError}
            </p>
          )}

          <div className="mt-4">
            {editing === g.gridId ? (
              <MapGridSetupForm
                initial={g}
                gbpLocations={gbpLocations}
                locate={actions.locate}
                onSubmit={save}
                onCancel={() => setEditing(null)}
              />
            ) : g.keywordsView.some((k) => k.latest) ? (
              <MapGridHeatmap grid={g} competitorsNote={competitorsNote} />
            ) : (
              !g.running && (
                <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">
                  No scan yet. {canEdit ? "Run now to see the first grid, or it" : "It"} runs at the next monthly scan.
                </p>
              )
            )}
          </div>
        </section>
      ))}

      <AlertDialog open={!!confirmDelete} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this map rank grid?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.label}: the grid and all its scans are deleted. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (confirmDelete) void remove(confirmDelete);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
