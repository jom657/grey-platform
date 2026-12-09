"use client";

// Team-only Business Profile controls from the old all-client GBP page (its component
// was deleted when the page became a cross-agency overview): Sync all
// (overview header) and the unlinked locations list with the auto-match backfill (/tools/gbp/unlinked). Both run on the team's GBP actions.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, RefreshCw, Search, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { LsaPanel, LeadAvatar } from "@/components/lsa/lsa-ui";
import {
  syncAllGbpClients, suggestGbpBackfill, applyGbpBackfill, type GbpBackfillSuggestion,
} from "@/actions/gbp";
import type { GbpLocation } from "@/lib/gbp/types";

export function GbpSyncAllButton() {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8 gap-1.5"
      disabled={pending}
      title="Pull the latest reviews for every client with linked locations"
      onClick={() =>
        start(async () => {
          const res = await syncAllGbpClients();
          toast.success(`Synced ${res.clients} client${res.clients === 1 ? "" : "s"} · ${res.synced} reviews${res.created ? ` · ${res.created} new` : ""}`);
        })
      }
    >
      <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
      Sync all
    </Button>
  );
}

export function GbpUnlinkedLocations({ locations }: { locations: GbpLocation[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [backfillOpen, setBackfillOpen] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = locations.filter((l) => !q || l.title.toLowerCase().includes(q) || (l.address ?? "").toLowerCase().includes(q));
  return (
    <LsaPanel>
      <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h3 className="text-[15px] font-semibold tracking-tight">Unlinked locations</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">Google locations not assigned to any client yet.</p>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5 h-8 shrink-0" onClick={() => setBackfillOpen(true)} title="Auto-match unassigned GBP locations to clients by name">
          <Wand2 className="h-3.5 w-3.5" />
          Suggest matches
        </Button>
      </div>
      <div className="px-5 pb-3">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search location or address…" className="h-9 pl-9" />
        </div>
      </div>
      <UnlinkedLocationsTable locations={shown} loaded query={query} />
      <BackfillDialog open={backfillOpen} onOpenChange={setBackfillOpen} onApplied={() => router.refresh()} />
    </LsaPanel>
  );
}

/* ---------- auto-match backfill dialog ---------- */
function BackfillDialog({ open, onOpenChange, onApplied }: {
  open: boolean; onOpenChange: (v: boolean) => void; onApplied: () => void;
}) {
  const [suggestions, setSuggestions] = useState<GbpBackfillSuggestion[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [loading, startLoading] = useTransition();
  const [applying, startApplying] = useTransition();

  useEffect(() => {
    if (!open) return;
    startLoading(async () => {
      setSuggestions(null);
      setChosen(new Set());
      const s = await suggestGbpBackfill();
      setSuggestions(s);
      setChosen(new Set(s.map((x) => x.locationName))); // all pre-selected
    });
  }, [open]);

  function toggle(locationName: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(locationName)) next.delete(locationName); else next.add(locationName);
      return next;
    });
  }
  function apply() {
    if (!suggestions) return;
    const picks = suggestions.filter((s) => chosen.has(s.locationName));
    if (picks.length === 0) return void toast.info("Nothing selected.");
    startApplying(async () => {
      const res = await applyGbpBackfill(picks.map((s) => ({ clientAccountId: s.clientAccountId, locationId: s.locationId })));
      toast.success(`Assigned ${res.applied} location${res.applied === 1 ? "" : "s"} to ${res.clients} client${res.clients === 1 ? "" : "s"}`);
      onOpenChange(false);
      onApplied();
    });
  }

  const count = suggestions?.length ?? 0;
  const busy = loading || applying;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-4 border-b border-border/50">
          <DialogTitle className="text-[15px] font-semibold inline-flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />
            Suggested GBP matches
          </DialogTitle>
          <DialogDescription className="text-[12px]">
            Confident name matches between unassigned Google locations and your clients. Review, then apply — you can still edit any client&apos;s GBP IDs afterward.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[52vh] overflow-y-auto px-2 py-2">
          {loading ? (
            <div className="space-y-2 p-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-12 rounded-xl border border-border/40 bg-card/30 animate-pulse" />)}</div>
          ) : count === 0 ? (
            <div className="px-4 py-12 text-center">
              <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20"><Check className="h-5 w-5 text-emerald-500 dark:text-emerald-400" /></span>
              <p className="mt-3 text-[13.5px] font-semibold">No new matches</p>
              <p className="mt-1 mx-auto max-w-xs text-[12px] text-muted-foreground leading-relaxed">Every location we could confidently match is already assigned. Assign the rest manually on the Clients page.</p>
            </div>
          ) : (
            <div className="space-y-1">
              {suggestions!.map((s) => {
                const on = chosen.has(s.locationName);
                return (
                  <button key={s.locationName} type="button" onClick={() => toggle(s.locationName)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${on ? "bg-emerald-500/[0.07] ring-1 ring-inset ring-emerald-500/20" : "hover:bg-muted/40"}`}>
                    <span className={`flex shrink-0 items-center justify-center rounded-[5px] ring-1 ring-inset transition-colors ${on ? "bg-emerald-500 ring-emerald-500 text-white" : "ring-border/70 bg-background"}`} style={{ width: 18, height: 18 }}>
                      {on && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium truncate">{s.title}</p>
                      {s.address && <p className="text-[11px] text-muted-foreground truncate">{s.address}</p>}
                    </div>
                    <span className="text-muted-foreground/50 shrink-0">→</span>
                    <div className="min-w-0 max-w-[42%] text-right">
                      <p className="text-[12.5px] font-medium truncate">{s.clientBusinessName}</p>
                      <p className={`text-[10.5px] font-medium ${s.clientActive ? "text-emerald-600/80 dark:text-emerald-400/80" : "text-rose-500/80"}`}>{s.clientActive ? "active" : "cancelled"}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-border/50 sm:justify-between items-center gap-2">
          <span className="text-[11.5px] text-muted-foreground tabular-nums">{count > 0 ? `${chosen.size} of ${count} selected` : ""}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" className="h-8" disabled={applying} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={busy || count === 0 || chosen.size === 0} onClick={apply}>
              {applying ? "Applying…" : `Apply ${chosen.size || ""}`.trim()}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UnlinkedLocationsTable({ locations, loaded, query }: { locations: GbpLocation[]; loaded: boolean; query: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr className="border-b border-border/50 [&>th]:h-10 [&>th]:px-5 [&>th]:text-left [&>th]:text-[11px] [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.08em] [&>th]:text-muted-foreground">
            <th>Location</th>
            <th>Address</th>
          </tr>
        </thead>
        <tbody>
          {!loaded ? (
            <tr><td colSpan={2} className="px-5 py-12 text-center text-[12.5px] text-muted-foreground">Loading…</td></tr>
          ) : locations.length === 0 ? (
            <tr><td colSpan={2} className="px-5 py-12 text-center text-[12.5px] text-muted-foreground">{query ? `No matches for “${query}”.` : "Every GBP location is linked to a client."}</td></tr>
          ) : (
            locations.map((l) => (
              <tr key={l.name} className="h-[56px] border-b border-border/30 last:border-0 hover:bg-muted/25 transition-colors">
                <td className="px-5">
                  <div className="flex items-center gap-3 min-w-0">
                    <LeadAvatar id={l.name} name={l.title} size={30} />
                    <span className="text-[13px] font-medium truncate">{l.title}</span>
                  </div>
                </td>
                <td className="px-5 text-[12.5px] text-muted-foreground truncate max-w-[360px]">{l.address ?? "—"}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      {loaded && locations.length > 0 && (
        <p className="px-5 py-3 text-[11.5px] text-muted-foreground border-t border-border/30">Link any of these from a client&apos;s <span className="font-medium">Locations</span> tab.</p>
      )}
    </div>
  );
}

