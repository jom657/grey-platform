"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export const ALL_CLIENTS = "__all";

type ClientOpt = { id: string; businessName: string; scheduled?: boolean };

/**
 * Searchable client dropdown for Tools → Content. Type to filter, Enter picks
 * the first match. `allLabel` adds an "All clients" row (value ALL_CLIENTS).
 */
export function ClientSelect({
  value,
  onChange,
  clients,
  allLabel,
  placeholder = "Choose a client",
  disabled,
  className,
}: {
  value: string;
  onChange: (id: string) => void;
  clients: ClientOpt[];
  allLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? clients.filter((c) => c.businessName.toLowerCase().includes(q)) : clients;
    return allLabel && !q ? [{ id: ALL_CLIENTS, businessName: allLabel }, ...list] : list;
  }, [clients, query, allLabel]);

  const selected =
    value === ALL_CLIENTS && allLabel ? allLabel : (clients.find((c) => c.id === value)?.businessName ?? null);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex h-9 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs transition-colors",
            "hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30",
            className
          )}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected ?? placeholder}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <div className="flex items-center gap-2 border-b border-border/60 px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && options[0]) {
                e.preventDefault();
                pick(options[0].id);
              }
            }}
            placeholder="Search clients"
            aria-label="Search clients"
            className="h-9 w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-72 overflow-y-auto p-1" role="listbox">
          {options.length === 0 ? (
            <p className="px-2 py-6 text-center text-[12.5px] text-muted-foreground">No client matches &ldquo;{query}&rdquo;</p>
          ) : (
            options.map((c) => (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={c.id === value}
                onClick={() => pick(c.id)}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[13px] hover:bg-muted/70"
              >
                <Check className={cn("h-3.5 w-3.5 shrink-0", c.id === value ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{c.businessName}</span>
                {"scheduled" in c && c.scheduled && (
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">scheduled</span>
                )}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
