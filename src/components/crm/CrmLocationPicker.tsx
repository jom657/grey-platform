"use client";

// Generic HighLevel sub-account picker. Used in two places:
//
//   1. Project Settings ("Link CRM sub-account")
//   2. AI Agents Client Settings (same purpose, different tenant column)
//
// Mirrors the existing MagnetClientPicker pattern (lazy-load on open,
// inline search, unlink at the bottom). Caller controls what server
// action to invoke via `onSelect`, so the same component drives both
// project- and client-scoped linkage without growing branches.

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, ChevronDown, Loader2, Plug, Search, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { listLocationOptions, type LocationOption } from "@/actions/crm";
import { useIsHidden } from "@/components/shared/modules-context";
import { cn } from "@/lib/utils";

type Props = {
  /** Current selection by locationId. `null` when nothing is linked yet. */
  currentLocationId: string | null;
  /** Display name of the current selection. Falls back to `locationId`
   *  when null (locations sometimes install without a fetched name). */
  currentLocationName: string | null;
  /** Called when the user picks a row or clicks unlink (`null`). The
   *  consumer wires this to a server action — picker stays generic so
   *  it can drive project + client linkage from the same component. */
  onSelect: (locationId: string | null) => Promise<void>;
  /** Optional override for the trigger button label when nothing is
   *  selected. Defaults to "Link CRM sub-account". */
  placeholder?: string;
  /** Tighter trigger style for use inside form rows. */
  compact?: boolean;
};

export function CrmLocationPicker({
  currentLocationId,
  currentLocationName,
  onSelect,
  placeholder = "Link CRM sub-account",
  compact = false,
}: Props) {
  const crmHidden = useIsHidden()("/admin/integrations/crm");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<LocationOption[] | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Lazy-load: only hit the server when the popover first opens. We keep
  // options cached for the lifetime of the component so reopening is
  // instant — admin pages aren't long-lived enough to worry about
  // staleness here.
  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    listLocationOptions()
      .then((opts) => {
        if (!cancelled) setOptions(opts);
      })
      .catch(() => {
        if (!cancelled) setOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, options]);

  const loading = open && options === null;

  const filtered = useMemo(() => {
    if (!options) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        (o.name ?? "").toLowerCase().includes(q) ||
        o.locationId.toLowerCase().includes(q)
    );
  }, [options, filter]);

  const pick = (locationId: string | null) => {
    setError(null);
    startTransition(async () => {
      try {
        await onSelect(locationId);
        setOpen(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  };

  const label =
    currentLocationName ??
    (currentLocationId ? `Location ${currentLocationId.slice(0, 8)}…` : null);

  return (
    <div className="space-y-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size={compact ? "sm" : "default"}
            className={cn("gap-1.5", compact && "h-8 text-[12px]")}
            disabled={pending}
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plug className="h-3.5 w-3.5 opacity-70" />
            )}
            {label ?? placeholder}
            <ChevronDown className="h-3.5 w-3.5 opacity-60 ml-0.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[340px] p-0 overflow-hidden"
        >
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search sub-account…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
          <div className="max-h-[300px] overflow-y-auto py-1">
            {loading && (
              <div className="flex items-center justify-center py-6 text-[12px] text-muted-foreground gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </div>
            )}
            {!loading && filtered.length === 0 && options?.length === 0 && (
              <div className="px-3 py-4 text-[12px] text-muted-foreground text-center space-y-2">
                <p>No HighLevel sub-accounts connected yet.</p>
                {!crmHidden && (
                  <a
                    href="/admin/integrations/crm"
                    className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                  >
                    Connect one →
                  </a>
                )}
              </div>
            )}
            {!loading && filtered.length === 0 && (options?.length ?? 0) > 0 && (
              <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
                No matches
              </p>
            )}
            {!loading &&
              filtered.map((o) => {
                const selected = o.locationId === currentLocationId;
                return (
                  <button
                    key={o.locationId}
                    type="button"
                    onClick={() => pick(o.locationId)}
                    className={cn(
                      "w-full flex items-center gap-2 px-3 py-2 text-[13px] text-left hover:bg-muted/60 transition-colors",
                      selected && "bg-primary/8"
                    )}
                    disabled={pending}
                  >
                    <Check
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        selected ? "text-primary" : "text-transparent"
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">
                        {o.name ?? (
                          <span className="text-muted-foreground italic">
                            (unnamed)
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate font-mono">
                        {o.locationId}
                      </p>
                    </div>
                  </button>
                );
              })}
          </div>
          {currentLocationId != null && (
            <div className="border-t border-border/60 px-2 py-1.5">
              <button
                type="button"
                onClick={() => pick(null)}
                disabled={pending}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground hover:text-rose-500 hover:bg-rose-500/8 rounded-md transition-colors"
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink CRM sub-account
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {error && (
        <p className="text-[11px] text-rose-500">{error}</p>
      )}
    </div>
  );
}
