"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, EyeOff, Loader2, RefreshCw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  listSeoUtilsLinks,
  setSeoUtilsLink,
  syncSeoUtilsNow,
  type SeoUtilsLinkRow,
  type SeoUtilsLinksData,
} from "@/actions/seo-utils";

type Filter = "review" | "linked" | "ignored";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "review", label: "Needs review" },
  { id: "linked", label: "Linked" },
  { id: "ignored", label: "Ignored" },
];

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "No runs yet";

function StatusChip({ row }: { row: SeoUtilsLinkRow }) {
  if (row.status === "CONFIRMED")
    return <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">Linked</span>;
  if (row.status === "IGNORED")
    return <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-inset ring-border">Ignored</span>;
  return (
    <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
      {row.client ? (row.suggestedReason === "place_id" ? "Suggested · same Google listing" : "Suggested · same name") : "No match"}
    </span>
  );
}

export function SeoUtilsLinksView({ initial, configured }: { initial: SeoUtilsLinksData; configured: boolean }) {
  const [data, setData] = useState(initial);
  const [filter, setFilter] = useState<Filter>("review");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, startSync] = useTransition();

  const options = useMemo(() => data.clients.map((c) => ({ value: c.id, label: c.name })), [data.clients]);
  const counts = useMemo(
    () => ({
      review: data.links.filter((l) => l.status === "SUGGESTED").length,
      linked: data.links.filter((l) => l.status === "CONFIRMED").length,
      ignored: data.links.filter((l) => l.status === "IGNORED").length,
    }),
    [data.links]
  );
  const rows = data.links.filter((l) => {
    const inFilter = filter === "review" ? l.status === "SUGGESTED" : filter === "linked" ? l.status === "CONFIRMED" : l.status === "IGNORED";
    const q = query.trim().toLowerCase();
    return inFilter && (!q || l.label.toLowerCase().includes(q) || (l.client?.name.toLowerCase().includes(q) ?? false));
  });

  async function refresh() {
    setData(await listSeoUtilsLinks("GRID"));
  }

  async function update(row: SeoUtilsLinkRow, status: "CONFIRMED" | "IGNORED" | "SUGGESTED", clientAccountId: string | null) {
    setBusyId(row.id);
    try {
      const r = await setSeoUtilsLink(row.id, { status, clientAccountId });
      if (!r.ok) return void toast.error(r.error);
      toast.success(status === "CONFIRMED" ? "Linked" : status === "IGNORED" ? "Ignored" : "Moved back to review");
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  function sync() {
    startSync(async () => {
      const r = await syncSeoUtilsNow();
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Synced: ${r.runs} new runs, ${r.newLinks} new reports`);
      await refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-border/60 bg-muted/85 p-0.5 dark:bg-card/40">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                filter === f.id ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label} <span className="tabular-nums text-muted-foreground">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search reports or clients" className="h-9 w-64" />
        <div className="ml-auto flex items-center gap-3 text-[12.5px] text-muted-foreground">
          <span>
            {!configured
              ? "Bridge not set up"
              : data.lastImportAt
                ? `Last sync ${new Date(data.lastImportAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
                : "Never synced"}
          </span>
          <Button size="sm" variant="outline" onClick={sync} disabled={!configured || syncing}>
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Sync now
          </Button>
        </div>
      </div>

      {data.lastError && (
        <p className="rounded-lg border border-rose-500/25 bg-rose-500/8 px-3 py-2 text-[12.5px] text-rose-600 dark:text-rose-400">
          The last sync stopped: {data.lastError}. Already-imported runs are kept; the next sync continues from where it stopped.
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Grid report</th>
              <th className="px-4 py-2.5 font-medium">Keywords</th>
              <th className="px-4 py-2.5 font-medium">Last run</th>
              <th className="px-4 py-2.5 font-medium">Client</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  {data.links.length === 0
                    ? configured
                      ? "No reports yet. Press Sync now to read SEO Utils."
                      : "Set SEO_UTILS_BRIDGE_URL and SEO_UTILS_BRIDGE_TOKEN to read SEO Utils."
                    : "Nothing here."}
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const choice = picked[row.id] ?? row.client?.id ?? null;
              const busy = busyId === row.id;
              return (
                <tr key={row.id} className="border-b border-border/40 last:border-0 align-middle">
                  <td className="px-4 py-2.5 max-w-[420px]">
                    <div className="truncate font-medium" title={row.label}>{row.label}</div>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{row.keywordCount}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{fmtDate(row.lastRunAt)}</td>
                  <td className="px-4 py-2.5 min-w-[240px]">
                    {row.status === "IGNORED" ? (
                      <span className="text-muted-foreground">-</span>
                    ) : (
                      <SearchableSelect
                        options={options}
                        value={choice}
                        onChange={(v) => setPicked((p) => ({ ...p, [row.id]: v }))}
                        placeholder="Pick a client"
                        searchPlaceholder="Search clients"
                        emptyText="No active client found"
                        disabled={busy}
                      />
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap"><StatusChip row={row} /></td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1.5">
                      {row.status !== "IGNORED" && (
                        <Button
                          size="sm"
                          disabled={busy || !choice || (row.status === "CONFIRMED" && choice === row.client?.id)}
                          onClick={() => update(row, "CONFIRMED", choice)}
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          {row.status === "CONFIRMED" ? "Save" : "Confirm"}
                        </Button>
                      )}
                      {row.status === "SUGGESTED" && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => update(row, "IGNORED", null)}>
                          <EyeOff className="h-3.5 w-3.5" />
                          Ignore
                        </Button>
                      )}
                      {row.status !== "SUGGESTED" && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => update(row, "SUGGESTED", row.status === "IGNORED" ? null : row.client?.id ?? null)}>
                          <Undo2 className="h-3.5 w-3.5" />
                          {row.status === "IGNORED" ? "Restore" : "Unlink"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
