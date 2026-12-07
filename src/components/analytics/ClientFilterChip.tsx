"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type ClientFilterOption = {
  id: string;
  businessName: string;
  clientName: string | null;
  /** Shown under the client name in the analytics band. */
  website?: string | null;
};

export function ClientFilterChip({
  value,
  options,
  onChange,
  disabled,
  locked = false,
  tone = "default",
}: {
  value: string | null;
  options: ClientFilterOption[];
  onChange: (id: string | null) => void;
  disabled?: boolean;
  /** When true, the chip enforces "scoped to a specific client": the
   *  "All clients" option and the clear (×) button are hidden. CLIENT
   *  users see this — admins/managers don't. With a single allowed
   *  client the popover trigger is rendered as informational (no
   *  popover opens) since there's nothing to switch to. */
  locked?: boolean;
  /** "band": light-on-dark style for the analytics band. */
  tone?: "default" | "band";
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");

  const current = useMemo(
    () => (value != null ? options.find((o) => o.id === value) ?? null : null),
    [value, options]
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.businessName.toLowerCase().includes(q) ||
        (o.clientName ?? "").toLowerCase().includes(q)
    );
  }, [options, filter]);

  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
    setFilter("");
  };

  // Locked + only one allowed client → render as a static info chip with
  // no popover. Locked + multiple → popover stays interactive, but hides
  // "All clients" and the clear (×) button (handled below).
  const lockedSingle = locked && options.length <= 1;

  return (
    <div className="flex items-center gap-1">
      <Popover
        open={lockedSingle ? false : open}
        onOpenChange={lockedSingle ? undefined : setOpen}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || lockedSingle}
            className={cn(
              "an-press h-8 gap-1.5 text-[12px] font-normal max-w-[220px]",
              tone === "band"
                ? "h-9 rounded-[12px] border-white/15 bg-white/5 text-[13px] text-white hover:bg-white/10 hover:text-white"
                : current
                  ? "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 border-transparent hover:bg-primary/18"
                  : "",
              lockedSingle && "opacity-100 cursor-default"
            )}
          >
            {current ? (
              <Check className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Users className="h-3.5 w-3.5 opacity-70 shrink-0" />
            )}
            <span className="truncate">{current?.businessName ?? "All clients"}</span>
            {!lockedSingle && (
              <ChevronDown className="h-3.5 w-3.5 opacity-60 shrink-0" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[320px] p-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search client…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
          <div className="max-h-[300px] overflow-y-auto py-1">
            {!locked && (
              <button
                type="button"
                onClick={() => pick(null)}
                className={cn(
                  "w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-muted/60 transition-colors",
                  value === null && "bg-primary/8"
                )}
              >
                <Users
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    value === null ? "text-primary" : "text-muted-foreground"
                  )}
                />
                <span className="font-medium">All clients</span>
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {options.length}
                </span>
              </button>
            )}
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
                No matches
              </p>
            )}
            {filtered.map((o) => {
              const selected = o.id === value;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => pick(o.id)}
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-muted/60 transition-colors",
                    selected && "bg-primary/8"
                  )}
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
        </PopoverContent>
      </Popover>
      {current && !locked && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => pick(null)}
          disabled={disabled}
          title="Clear client filter"
          className={tone === "band" ? "h-9 w-9 text-white/70 hover:bg-white/10 hover:text-white" : "h-8 w-8 text-muted-foreground hover:text-foreground"}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
