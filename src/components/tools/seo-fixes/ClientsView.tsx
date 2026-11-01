"use client";

import { useMemo, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Play, Search, Settings2, Wrench } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import type { SeoFixType } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { scanClientNow, type SeoClientRow } from "@/actions/seo-fixes";
import { SCAN_TYPES, TYPE_LABEL } from "./fix-shared";
import { ClientServicesCard } from "@/components/tools/photos/ClientServicesCard";

type Group = "weekly" | "off" | "all";
const GROUPS: [Group, string, string][] = [
  ["weekly", "In weekly scan", "Active clients the Monday-night scan covers"],
  ["off", "Off", "Switched off with the gear: skipped by the weekly scan"],
  ["all", "All", "Every active client with GSC data"],
];

type StatusFilter = "any" | "open" | "never" | "attention";
const STATUSES: [StatusFilter, string][] = [
  ["any", "Any status"],
  ["open", "Has open fixes"],
  ["never", "Not scanned yet"],
  ["attention", "Needs attention"],
];
const STATUS_TEST: Record<StatusFilter, (r: SeoClientRow) => boolean> = {
  any: () => true,
  open: (r) => r.open > 0,
  never: (r) => !r.lastScanAt,
  attention: (r) => r.paused || r.lastScanFailed || r.unreadablePages > 0,
};

function StatusChip({ r }: { r: SeoClientRow }) {
  const chip = (label: string, cls: string) => (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${cls}`}
    >
      {label}
    </span>
  );
  if (r.scanning)
    return chip(
      "Scanning…",
      "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
    );
  if (!r.enabled)
    return chip("Off", "bg-muted text-muted-foreground ring-border/50");
  if (r.paused)
    return chip(
      `Paused: ${r.open} open`,
      "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
    );
  return null;
}

function ScanNow({ r, onStarted }: { r: SeoClientRow; onStarted: () => void }) {
  const [types, setTypes] = useState<SeoFixType[]>(SCAN_TYPES);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  async function start() {
    setStarting(true);
    try {
      const res = await scanClientNow(r.id, types);
      if (res.ok) {
        toast.success(`${r.businessName}: ${res.message}`);
        setOpen(false);
      } else toast.error(`${r.businessName}: ${res.message}`);
    } catch {
      toast.error(`${r.businessName}: couldn't start the scan. Try again.`);
    } finally {
      setStarting(false);
      onStarted();
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          disabled={r.scanning}
        >
          {r.scanning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          {r.scanning ? "Scanning…" : "Scan now"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3">
        <p className="text-[12.5px] font-semibold">Scan {r.businessName} for</p>
        <div className="space-y-2">
          {SCAN_TYPES.map((t) => (
            <label key={t} className="flex items-center gap-2 text-[12.5px]">
              <Checkbox
                checked={types.includes(t)}
                onCheckedChange={(v) =>
                  setTypes((cur) =>
                    v ? [...cur, t] : cur.filter((x) => x !== t),
                  )
                }
              />
              {TYPE_LABEL[t]}
            </label>
          ))}
        </div>
        <p className="text-[11.5px] text-muted-foreground">
          Adds up to {r.cap} new fixes. Takes a few minutes.
        </p>
        <Button
          size="sm"
          className="w-full"
          disabled={starting || types.length === 0}
          onClick={start}
        >
          {starting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Start scan
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/* Last scan stopped for lack of services: add them here (Find with AI / Enter manually), then scan. */
function AddServices({ r, onAdded }: { r: SeoClientRow; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState(false);
  if (added && !open)
    return (
      <p className="text-emerald-600 dark:text-emerald-400">
        Services added. Scan now to get fixes.
      </p>
    );
  // The row opens the client's queue on click; keep these clicks (and the portaled popover's) inside.
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <p className="text-rose-600 dark:text-rose-300">{r.lastScanMessage}</p>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className="mt-1.5 h-7 gap-1.5 text-[12px]">
            <Wrench className="h-3.5 w-3.5" />
            Add services
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[400px] p-2">
          <ClientServicesCard
            clientId={r.id}
            onSaved={() => {
              setAdded(true);
              onAdded();
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/* By client view: one row per active client with its queue, last scan and Scan now. */
export function ClientsView({
  rows,
  canManage,
  onPickClient,
  onSettings,
  onChanged,
}: {
  rows: SeoClientRow[];
  canManage: boolean;
  onPickClient: (id: string) => void;
  onSettings: (r: SeoClientRow) => void;
  onChanged: () => void;
}) {
  const [group, setGroup] = useState<Group>("weekly");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("any");

  const counts = useMemo(
    () => ({
      weekly: rows.filter((r) => r.enabled).length,
      off: rows.filter((r) => !r.enabled).length,
      all: rows.length,
    }),
    [rows],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (group === "all" || (group === "weekly" ? r.enabled : !r.enabled)) &&
        (!q || r.businessName.toLowerCase().includes(q)) &&
        STATUS_TEST[status](r),
    );
  }, [rows, group, query, status]);

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
        <p className="text-[14px] font-semibold">
          No active clients with GSC data
        </p>
        <p className="mt-1 text-[12.5px] text-muted-foreground">
          Link a client to its analytics client in Project Settings first.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {GROUPS.map(([g, label, hint]) => (
          <button
            key={g}
            onClick={() => setGroup(g)}
            title={hint}
            className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${group === g ? "bg-primary/12 text-primary ring-primary/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}
          >
            {label} <span className="tabular-nums opacity-70">{counts[g]}</span>
          </button>
        ))}
        <div className="relative w-full sm:ml-auto sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients"
            aria-label="Search clients"
            className="h-9 pl-8 text-[13px]"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => setStatus(v as StatusFilter)}
        >
          <SelectTrigger
            className="h-9 w-full text-[13px] sm:w-48"
            aria-label="Status"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map(([s, label]) => (
              <SelectItem key={s} value={s}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {group === "off" && counts.off > 0 && (
        <p className="text-[12px] text-muted-foreground">
          These clients are skipped by the weekly scan. Scan now still works for
          them.
        </p>
      )}
      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-12 text-center">
          <p className="text-[14px] font-semibold">No clients match</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            {group === "off" && counts.off === 0
              ? "Every active client is in the weekly scan."
              : "Try another search or filter."}
          </p>
        </div>
      ) : (
        <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[68vh]">
          <table className="w-full min-w-[900px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
                <th className="p-2.5">Client</th>
                <th className="p-2.5 text-center">Open</th>
                <th className="p-2.5 text-center">Done (28d)</th>
                <th className="p-2.5" title="Estimated extra clicks a month from open title/meta fixes">
                  Est. clicks/mo
                </th>
                <th className="p-2.5">Last scan</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => onPickClient(r.id)}
                  className="cursor-pointer border-t border-border/50 align-top hover:bg-muted/30"
                >
                  <td className="p-2.5">
                    <p className="font-medium">{r.businessName}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <StatusChip r={r} />
                    </div>
                  </td>
                  <td className="p-2.5 text-center tabular-nums">{r.open}</td>
                  <td className="p-2.5 text-center tabular-nums">
                    {r.done28d}
                  </td>
                  <td className="p-2.5 tabular-nums">
                    {r.openGain ? `+${r.openGain}` : "—"}
                  </td>
                  <td className="p-2.5 max-w-[300px]">
                    {r.lastScanAt ? (
                      <span className="text-muted-foreground">
                        {formatDistanceToNow(new Date(r.lastScanAt), {
                          addSuffix: true,
                        })}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        Not scanned yet
                      </span>
                    )}
                    {!r.scanning && r.needsServices ? (
                      <AddServices r={r} onAdded={onChanged} />
                    ) : !r.scanning && r.lastScanMessage && (
                      <p
                        className={`line-clamp-2 ${r.lastScanFailed ? "text-rose-600 dark:text-rose-300" : ""}`}
                      >
                        {r.lastScanMessage}
                      </p>
                    )}
                    {r.unreadablePages > 0 && (
                      <p className="text-amber-600 dark:text-amber-300">
                        {r.unreadablePages}{" "}
                        {r.unreadablePages === 1 ? "page" : "pages"}{" "}
                        couldn&apos;t be read
                      </p>
                    )}
                  </td>
                  <td
                    className="p-2.5 whitespace-nowrap text-right"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {canManage && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8"
                        title="Autopilot settings"
                        aria-label="Autopilot settings"
                        onClick={() => onSettings(r)}
                      >
                        <Settings2 className="h-4 w-4" />
                      </Button>
                    )}
                    <ScanNow r={r} onStarted={onChanged} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
