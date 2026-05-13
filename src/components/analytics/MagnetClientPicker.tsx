"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, ChevronDown, Loader2, Search, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  linkProjectToMagnetClient,
  listMagnetClientsForPicker,
} from "@/actions/analytics";
import { cn } from "@/lib/utils";

type ClientOption = {
  id: number;
  businessName: string;
  clientName: string | null;
};

export function MagnetClientPicker({
  projectId,
  currentMagnetClientId,
  currentBusinessName,
  onLinked,
}: {
  projectId: string;
  currentMagnetClientId: number | null;
  currentBusinessName: string | null;
  onLinked?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ClientOption[] | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    listMagnetClientsForPicker()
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
        o.businessName.toLowerCase().includes(q) ||
        (o.clientName ?? "").toLowerCase().includes(q)
    );
  }, [options, filter]);

  const link = (id: number | null) => {
    startTransition(async () => {
      await linkProjectToMagnetClient(projectId, id);
      setOpen(false);
      onLinked?.();
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-[12px]"
          disabled={pending}
        >
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          )}
          {currentBusinessName ?? "Link a client"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[320px] p-0 overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search business name…"
            className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            autoFocus
          />
        </div>
        <div className="max-h-[260px] overflow-y-auto py-1">
          {loading && (
            <div className="flex items-center justify-center py-6 text-[12px] text-muted-foreground gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading…
            </div>
          )}
          {!loading && filtered.length === 0 && (
            <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
              No matches
            </p>
          )}
          {!loading &&
            filtered.map((o) => {
              const selected = o.id === currentMagnetClientId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => link(o.id)}
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-muted/60 transition-colors",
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
                    <p className="font-medium truncate">{o.businessName}</p>
                    {o.clientName && o.clientName !== o.businessName && (
                      <p className="text-[11px] text-muted-foreground truncate">
                        {o.clientName}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
        </div>
        {currentMagnetClientId != null && (
          <div className="border-t border-border/60 px-2 py-1.5">
            <button
              type="button"
              onClick={() => link(null)}
              disabled={pending}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground hover:text-rose-500 hover:bg-rose-500/8 rounded-md transition-colors"
            >
              <Unlink className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
