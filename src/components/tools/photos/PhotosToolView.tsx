"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Images, Loader2, Play, Search, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PhotoSettingsSheet } from "@/components/automations/PhotoSettingsSheet";
import { listPhotoClients, setPhotoEnrollment, startPhotoRun, type PhotoClientRow } from "@/actions/photos";
import { ChecklistChips } from "./ChecklistChips";
import { PhotoClientDetail } from "./PhotoClientDetail";

type Filter = "all" | "enrolled" | "setup";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["enrolled", "On"],
  ["setup", "Needs setup"],
];
const hasContext = (r: PhotoClientRow) => r.checklist.items.find((i) => i.key === "aiContext")?.state === "ok";

/* Tools → Photos: every client's Photo Optimization setup + runs; ?client= opens one. */
export function PhotosToolView({
  initialRows,
  automationReady,
  initialClientId,
  canManageSchedule,
}: {
  initialRows: PhotoClientRow[];
  automationReady: boolean;
  initialClientId: string | null;
  canManageSchedule: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [rows, setRows] = useState(initialRows);
  const [clientId, setClientId] = useState<string | null>(initialClientId);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [settingsFor, setSettingsFor] = useState<PhotoClientRow | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();

  const clients = useMemo(() => rows.map((r) => ({ id: r.id, businessName: r.businessName })), [rows]);
  const counts = useMemo(
    () => ({ all: rows.length, enrolled: rows.filter((r) => r.enrolled).length, setup: rows.filter((r) => !r.checklist.ready).length }),
    [rows]
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!q || r.businessName.toLowerCase().includes(q)) &&
        (filter === "all" || (filter === "enrolled" ? r.enrolled : !r.checklist.ready))
    );
  }, [rows, query, filter]);

  const refresh = useCallback(async () => {
    try {
      setRows((await listPhotoClients()).rows);
    } catch {
      toast.error("Couldn't refresh the list. Reload the page if it keeps happening.");
    }
  }, []);

  // Runs continue on the server for 5 to 15 minutes; refresh while any is going.
  const anyRunning = rows.some((r) => r.lastRun?.running);
  useEffect(() => {
    if (!anyRunning || clientId) return;
    const t = setInterval(refresh, 20_000);
    return () => clearInterval(t);
  }, [anyRunning, clientId, refresh]);

  function open(id: string | null) {
    setClientId(id);
    router.replace(id ? `${pathname}?client=${id}` : pathname, { scroll: false });
  }
  function toggle(r: PhotoClientRow, v: boolean) {
    startBusy(async () => {
      try {
        const res = await setPhotoEnrollment(r.id, v);
        if (!res.ok) toast.error(res.error);
      } catch {
        toast.error("Couldn't change the switch. Try again.");
      }
      await refresh();
    });
  }
  async function runNow(r: PhotoClientRow) {
    setStartingId(r.id);
    try {
      const res = await startPhotoRun(r.id);
      if (res.ok) toast.success(`${r.businessName}: ${res.message}`);
      else toast.error(`${r.businessName}: ${res.message}`);
    } catch {
      toast.error(`${r.businessName}: couldn't start the run. Try again.`);
    } finally {
      setStartingId(null);
      await refresh();
    }
  }

  if (clientId) {
    return (
      <PhotoClientDetail
        key={clientId}
        clientId={clientId}
        clients={clients}
        canManageSchedule={canManageSchedule}
        onPick={open}
        onBack={() => open(null)}
        onChanged={refresh}
      />
    );
  }

  return (
    <div className="space-y-4">
      {!automationReady && (
        <p className="rounded-xl bg-amber-500/12 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
          The Photo Optimization automation isn&apos;t set up yet, so Run now and the on/off switch are disabled.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients"
            aria-label="Search clients"
            className="h-9 pl-8 text-[13px]"
          />
        </div>
        {FILTERS.map(([f, label]) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}
          >
            {label} <span className="tabular-nums opacity-70">{counts[f]}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
            <Images className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">No clients match</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Try another search or filter.</p>
        </div>
      ) : (
        <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[75vh]">
          <table className="w-full min-w-[980px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
                <th className="p-2.5">Client</th>
                <th className="p-2.5">On</th>
                <th className="p-2.5">Setup</th>
                <th className="p-2.5">Last run</th>
                <th className="p-2.5 text-center">Pending</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => open(r.id)} className="cursor-pointer border-t border-border/50 align-top hover:bg-muted/30">
                  <td className="p-2.5 font-medium">{r.businessName}</td>
                  <td className="p-2.5" onClick={(e) => e.stopPropagation()}>
                    <Switch
                      checked={r.enrolled}
                      aria-label={`Photo automation for ${r.businessName}`}
                      disabled={busy || !automationReady || (!r.enrolled && !hasContext(r))}
                      onCheckedChange={(v) => toggle(r, v)}
                    />
                  </td>
                  <td className="p-2.5">
                    <ChecklistChips checklist={r.checklist} compact />
                  </td>
                  <td className="p-2.5 max-w-[340px]">
                    {r.lastRun ? (
                      <>
                        <span className="text-muted-foreground">{formatDistanceToNow(new Date(r.lastRun.at), { addSuffix: true })}</span>
                        {r.lastRun.running ? (
                          <p className="text-sky-600 dark:text-sky-300">Running…</p>
                        ) : (
                          r.lastRun.headline && (
                            <p className={`line-clamp-2 ${r.lastRun.ok ? "" : "text-rose-600 dark:text-rose-300"}`}>{r.lastRun.headline}</p>
                          )
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Not run yet</span>
                    )}
                  </td>
                  <td className="p-2.5 text-center tabular-nums">
                    {r.pending > 0 ? (
                      <span className="inline-flex rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
                        {r.pending}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/60">0</span>
                    )}
                  </td>
                  <td className="p-2.5 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                    <Button size="icon" variant="ghost" className="h-8 w-8" title="Photo settings" aria-label="Photo settings" onClick={() => setSettingsFor(r)}>
                      <Settings2 className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5"
                      disabled={!automationReady || startingId !== null || !!r.lastRun?.running || !hasContext(r)}
                      onClick={() => runNow(r)}
                    >
                      {startingId === r.id || r.lastRun?.running ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {r.lastRun?.running ? "Running…" : startingId === r.id ? "Starting…" : "Run now"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {settingsFor && (
        <PhotoSettingsSheet
          clientAccountId={settingsFor.id}
          clientName={settingsFor.businessName}
          open
          onOpenChange={(o) => {
            if (!o) {
              setSettingsFor(null);
              refresh();
            }
          }}
        />
      )}
    </div>
  );
}
