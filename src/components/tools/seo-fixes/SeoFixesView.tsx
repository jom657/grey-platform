"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { SeoFixStatus, SeoFixType } from "@prisma/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  getSeoResults,
  updateSeoAutopilotDailyCap,
  listSeoClients,
  listSeoFixes,
  type FixRow,
  type ResultsByType,
  type SeoClientRow,
} from "@/actions/seo-fixes";
import { FixQueue } from "./FixQueue";
import { ClientsView } from "./ClientsView";
import { FixPanel } from "./FixPanel";
import { ResultsTab } from "./ResultsTab";
import { SeoFixSettingsSheet } from "./SeoFixSettingsSheet";
import { FIX_TYPES, TYPE_LABEL, readPref, writePref } from "./fix-shared";

type View = "queue" | "clients";
type Tab = "fixes" | "results";
const ALL = "all";

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex rounded-lg p-0.5 ring-1 ring-inset ring-border/60 bg-muted/40 dark:bg-card/40">
      {options.map(([v, l]) => (
        <button
          key={v}
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${value === v ? "bg-background text-foreground shadow-xs dark:bg-primary/15 dark:text-primary" : "text-muted-foreground hover:text-foreground"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/* Admin only: how many Autopilot runs (scans + regenerates) may start per PHT day. */
function DailyCapEditor({ used, cap, onSaved }: { used: number; cap: number; onSaved: () => void }) {
  const [value, setValue] = useState(String(cap));
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setValue(String(cap)); }}>
      <PopoverTrigger asChild>
        <button className="underline decoration-dotted underline-offset-2 hover:text-foreground">
          runs today {used}/{cap}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2">
        <p className="text-[12.5px] font-semibold">Daily SEO Autopilot limit</p>
        <p className="text-[11.5px] text-muted-foreground">Scans and regenerates per day (PHT). Automations share the Max subscription.</p>
        <div className="flex gap-2">
          <Input type="number" min={1} max={200} value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-24" aria-label="Daily limit" />
          <Button
            size="sm"
            className="h-8"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const r = await updateSeoAutopilotDailyCap(Number(value));
                if (r.ok) {
                  toast.success(r.message);
                  setOpen(false);
                  onSaved();
                } else toast.error(r.message);
              } catch {
                toast.error("Couldn't save. Try again.");
              } finally {
                setSaving(false);
              }
            }}
          >
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/* Tools → SEO Fixes: the queue (or per-client list), the fix panel, and results. */
export function SeoFixesView({
  initialFixes,
  initialClients,
}: {
  initialFixes: Awaited<ReturnType<typeof listSeoFixes>>;
  initialClients: Awaited<ReturnType<typeof listSeoClients>>;
}) {
  const [tab, setTab] = useState<Tab>("fixes");
  const [view, setView] = useState<View>("queue");
  const [clientFilter, setClientFilter] = useState<string>(ALL);
  const [typeFilter, setTypeFilter] = useState<string>(ALL);
  const [statusFilter, setStatusFilter] = useState<SeoFixStatus>("OPEN");
  const [fixes, setFixes] = useState<FixRow[]>(initialFixes.rows);
  const [strip, setStrip] = useState(initialFixes.strip);
  const [clients, setClients] = useState(initialClients);
  const [results, setResults] = useState<ResultsByType[] | null>(null);
  const [openFix, setOpenFix] = useState<string | null>(null);
  const [settingsFor, setSettingsFor] = useState<SeoClientRow | null>(null);

  // Per-viewer preferences (view + client filter); the page works without them.
  useEffect(() => {
    const v = readPref("seoFixes.view");
    if (v === "queue" || v === "clients") setView(v);
    const c = readPref("seoFixes.client");
    if (c && initialClients.rows.some((r) => r.id === c)) setClientFilter(c);
  }, [initialClients.rows]);

  const refreshFixes = useCallback(async () => {
    try {
      const r = await listSeoFixes({
        clientAccountId: clientFilter === ALL ? undefined : clientFilter,
        type: typeFilter === ALL ? undefined : (typeFilter as SeoFixType),
        status: statusFilter,
      });
      setFixes(r.rows);
      setStrip(r.strip);
    } catch {
      toast.error("Couldn't refresh the fixes. Reload the page if it keeps happening.");
    }
  }, [clientFilter, typeFilter, statusFilter]);

  const refreshClients = useCallback(async () => {
    try {
      setClients(await listSeoClients());
    } catch {
      /* keep the last list */
    }
  }, []);

  useEffect(() => {
    refreshFixes();
  }, [refreshFixes]);

  useEffect(() => {
    if (tab === "results" && !results) getSeoResults().then((r) => setResults(r.byType)).catch(() => setResults([]));
  }, [tab, results]);

  // Scans run in the background for a few minutes; poll while any is going.
  const anyScanning = clients.rows.some((r) => r.scanning);
  const [wasScanning, setWasScanning] = useState<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(clients.rows.filter((r) => r.scanning).map((r) => r.id));
    for (const id of wasScanning) {
      if (!now.has(id)) {
        const r = clients.rows.find((x) => x.id === id);
        if (r) (r.lastScanFailed ? toast.error : toast.success)(`${r.businessName}: ${r.lastScanMessage ?? "scan finished"}`);
        refreshFixes();
      }
    }
    setWasScanning(now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients]);
  useEffect(() => {
    if (!anyScanning) return;
    const t = setInterval(refreshClients, 5000);
    return () => clearInterval(t);
  }, [anyScanning, refreshClients]);

  function pickView(v: View) {
    setView(v);
    writePref("seoFixes.view", v);
  }
  function pickClient(id: string) {
    setClientFilter(id);
    writePref("seoFixes.client", id === ALL ? null : id);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<Tab>
          label="Section"
          value={tab}
          onChange={setTab}
          options={[
            ["fixes", "Fixes"],
            ["results", "Results"],
          ]}
        />
        <p className="text-[12.5px] text-muted-foreground tabular-nums">
          <span className="font-semibold text-foreground">{strip.open}</span> open · <span className="font-semibold text-foreground">{strip.doneThisMonth}</span> done this month ·{" "}
          <span title="Estimated extra clicks a month from open title/meta fixes">
            <span className="font-semibold text-foreground">+{strip.openGain}</span> clicks/mo est.
          </span>{" "}
          ·{" "}
          {clients.isAdmin ? (
            <DailyCapEditor used={clients.usage.used} cap={clients.usage.cap} onSaved={refreshClients} />
          ) : (
            <>
              runs today {clients.usage.used}/{clients.usage.cap}
            </>
          )}
        </p>
      </div>

      {tab === "results" ? (
        results ? <ResultsTab byType={results} /> : <p className="text-[12.5px] text-muted-foreground">Loading…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented<View>
              label="View"
              value={view}
              onChange={pickView}
              options={[
                ["queue", "Queue"],
                ["clients", "By client"],
              ]}
            />
            {view === "queue" && (
              <>
                <Select value={clientFilter} onValueChange={pickClient}>
                  <SelectTrigger className="h-9 w-full text-[13px] sm:w-56" aria-label="Client">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All clients</SelectItem>
                    {clients.rows.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.businessName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger className="h-9 w-[46%] text-[13px] sm:w-44" aria-label="Fix type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All types</SelectItem>
                    {FIX_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {TYPE_LABEL[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as SeoFixStatus)}>
                  <SelectTrigger className="h-9 w-[46%] text-[13px] sm:w-36" aria-label="Status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OPEN">Open</SelectItem>
                    <SelectItem value="DONE">Done</SelectItem>
                    <SelectItem value="SKIPPED">Skipped</SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
          </div>

          {view === "queue" ? (
            <FixQueue rows={fixes} onOpen={setOpenFix} showClient={clientFilter === ALL} />
          ) : (
            <ClientsView
              rows={clients.rows}
              canManage={clients.canManage}
              onPickClient={(id) => {
                pickClient(id);
                pickView("queue");
              }}
              onSettings={setSettingsFor}
              onChanged={refreshClients}
            />
          )}
        </>
      )}

      <FixPanel
        fixId={openFix}
        onClose={() => setOpenFix(null)}
        onChanged={() => {
          refreshFixes();
          refreshClients();
          setResults(null);
        }}
      />
      <SeoFixSettingsSheet
        key={settingsFor?.id ?? "none"}
        row={settingsFor}
        onClose={(changed) => {
          setSettingsFor(null);
          if (changed) refreshClients();
        }}
      />
    </div>
  );
}
