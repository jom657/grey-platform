"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { ChevronLeft, ExternalLink, Loader2, Play, Settings2, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { LsaPanel } from "@/components/lsa/lsa-ui";
import { PhotoSettingsSheet } from "@/components/automations/PhotoSettingsSheet";
import { ClientSelect } from "@/components/tools/content/ClientSelect";
import {
  getPhotoPanelState,
  getPhotoClientChecklist,
  listPhotoRuns,
  startPhotoRun,
  setPhotoEnrollment,
} from "@/actions/photos";
import type { PhotoChecklist } from "@/lib/photos/checklist";
import { ChecklistChips } from "./ChecklistChips";
import { PhotoResultsTable } from "./PhotoResultsTable";
import { ClientServicesCard } from "./ClientServicesCard";

type Panel = Awaited<ReturnType<typeof getPhotoPanelState>>;
type Run = Awaited<ReturnType<typeof listPhotoRuns>>[number];

/* One client on Tools → Photos: status + Run now + Settings, the results table, run history. */
export function PhotoClientDetail({
  clientId,
  clients,
  canManageSchedule,
  onPick,
  onBack,
  onChanged,
}: {
  clientId: string;
  clients: { id: string; businessName: string }[];
  canManageSchedule: boolean;
  onPick: (id: string) => void;
  onBack: () => void;
  onChanged: () => void;
}) {
  const name = clients.find((c) => c.id === clientId)?.businessName ?? "Client";
  const [panel, setPanel] = useState<Panel | null>(null);
  const [checklist, setChecklist] = useState<PhotoChecklist | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, startBusy] = useTransition();
  const [starting, startStarting] = useTransition();

  // Was a run in progress at the last refresh? When a refresh finds it done,
  // say so and reload the photos it produced.
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      const [p, c, r] = await Promise.all([getPhotoPanelState(clientId), getPhotoClientChecklist(clientId), listPhotoRuns(clientId)]);
      const running = !!p.lastRun?.running;
      if (wasRunning.current && !running && p.lastRun) {
        const line = p.lastRun.headline || (p.lastRun.ok ? "Run finished" : "Run failed");
        if (p.lastRun.ok) toast.success(line);
        else toast.error(line);
        setReloadKey((k) => k + 1);
        onChanged();
      }
      wasRunning.current = running;
      setPanel(p);
      setChecklist(c);
      setRuns(r);
    } catch {
      toast.error("Couldn't refresh this client. Reload the page if it keeps happening.");
    }
  }, [clientId, onChanged]);

  // A run takes 5 to 15 minutes and continues on the server; while one is in
  // progress, check every 15 s.
  const inProgress = !!panel?.lastRun?.running;
  useEffect(() => {
    if (!inProgress) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [inProgress, load]);

  // Mounted with key={clientId}, so state starts empty for each client.
  useEffect(() => {
    let live = true;
    Promise.all([getPhotoPanelState(clientId), getPhotoClientChecklist(clientId), listPhotoRuns(clientId)])
      .then(([p, c, r]) => {
        if (!live) return;
        wasRunning.current = !!p.lastRun?.running;
        setPanel(p);
        setChecklist(c);
        setRuns(r);
      })
      .catch(() => live && toast.error("Couldn't load this client. Reload the page."));
    return () => {
      live = false;
    };
  }, [clientId]);

  function toggle(v: boolean) {
    startBusy(async () => {
      try {
        const res = await setPhotoEnrollment(clientId, v);
        if (res.ok) toast.success(v ? "Photo automation on for this client" : "Photo automation off for this client");
        else toast.error(res.error);
      } catch {
        toast.error("Couldn't change the switch. Try again.");
      }
      await load();
      onChanged();
    });
  }

  function runNow() {
    startStarting(async () => {
      try {
        const res = await startPhotoRun(clientId);
        if (res.ok) toast.success(res.message);
        else toast.error(res.message);
      } catch {
        toast.error("Couldn't start the run. Try again.");
      }
      await load();
      onChanged();
    });
  }

  const runHint = !panel?.automation
    ? "The Photo Optimization automation isn't set up yet."
    : !panel.hasContext
      ? "Add this client's AI Context first (Clients page → Brain)."
      : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="h-4 w-4" />
          All clients
        </button>
        <ClientSelect value={clientId} onChange={onPick} clients={clients} className="w-full sm:w-72" />
      </div>

      <LsaPanel bodyClassName="p-4 space-y-3">
        {!panel || !checklist ? (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <h2 className="text-[16px] font-bold tracking-tight">{name}</h2>
              <label className="inline-flex items-center gap-2.5 cursor-pointer">
                <Switch
                  checked={panel.enrolled}
                  disabled={busy || !panel.automation || (!panel.enrolled && !panel.hasContext)}
                  onCheckedChange={toggle}
                />
                <span className="text-[13px] font-semibold">Automation {panel.enrolled ? "on" : "off"}</span>
              </label>
              <span className="text-[12.5px] text-muted-foreground">{panel.autoPublish ? "Auto-publish" : "Approval required"}</span>
              <span className="text-[12.5px] text-muted-foreground">
                {panel.lastRun ? `Last run ${formatDistanceToNow(new Date(panel.lastRun.at), { addSuffix: true })}` : "Not run yet"}
              </span>
              {panel.automation?.enabled && panel.automation.nextRunAt && (
                <span className="text-[12.5px] text-muted-foreground">
                  Next run {format(new Date(panel.automation.nextRunAt), "MMM d")}
                </span>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {canManageSchedule && (
                  <Link
                    href="/automations/photo-optimization"
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    Automation schedule <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                )}
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setSettingsOpen(true)}>
                  <Settings2 className="h-3.5 w-3.5" />
                  Settings
                </Button>
                <Button
                  size="sm"
                  className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                  disabled={starting || inProgress || !!runHint}
                  title={runHint ?? (inProgress ? "A run is in progress. This page updates when it's done." : undefined)}
                  onClick={runNow}
                >
                  {starting || inProgress ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  {inProgress && panel?.lastRun
                    ? `Running, started ${formatDistanceToNow(new Date(panel.lastRun.at), { addSuffix: true })}`
                    : starting
                      ? "Starting…"
                      : "Run now"}
                </Button>
              </div>
            </div>
            <ChecklistChips checklist={checklist} />
            {panel.lastRun?.headline && (
              <p className={`text-[12.5px] ${panel.lastRun.ok ? "text-muted-foreground" : "text-rose-600 dark:text-rose-300"}`}>
                {panel.lastRun.headline}
              </p>
            )}
          </>
        )}
      </LsaPanel>

      <ClientServicesCard
        clientId={clientId}
        onSaved={() => {
          load();
          onChanged();
        }}
      />

      <PhotoResultsTable clientId={clientId} enrolled={panel?.enrolled ?? false} reloadKey={reloadKey} />

      <section className="space-y-2">
        <h3 className="text-[13px] font-semibold">Run history</h3>
        {runs.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">No runs yet.</p>
        ) : (
          <div className="rounded-2xl border border-border/60 divide-y divide-border/50 overflow-hidden">
            {runs.map((r) => (
              <button
                key={r.id}
                onClick={() => setOpenRun(openRun === r.id ? null : r.id)}
                aria-expanded={openRun === r.id}
                className="block w-full p-3 text-left hover:bg-muted/30"
              >
                <div className="flex items-center gap-2.5 text-[12.5px]">
                  {r.running ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-600 dark:text-sky-300" />
                  ) : r.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                  )}
                  <span className="tabular-nums text-muted-foreground whitespace-nowrap">{format(new Date(r.at), "MMM d, h:mm a")}</span>
                  <span className="min-w-0 truncate">{r.running ? "Running…" : r.text.split("\n")[0] || r.status}</span>
                  {r.durationMs != null && (
                    <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{Math.round(r.durationMs / 1000)}s</span>
                  )}
                </div>
                {openRun === r.id && r.text && (
                  <pre className="mt-2 whitespace-pre-wrap font-sans text-[12px] text-muted-foreground">{r.text}</pre>
                )}
              </button>
            ))}
          </div>
        )}
      </section>

      <PhotoSettingsSheet
        clientAccountId={clientId}
        clientName={name}
        open={settingsOpen}
        onOpenChange={(o) => {
          setSettingsOpen(o);
          if (!o) {
            load();
            onChanged();
          }
        }}
      />
    </div>
  );
}
