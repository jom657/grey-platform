"use client";

// Searchable multi-select for board assignees. Mirrors the CrmLocationPicker
// popover-with-inline-search pattern (no cmdk dependency in this repo).

import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UserAvatar } from "@/components/shared/user-avatar";
import { cn } from "@/lib/utils";
import type { ProjectMember } from "./types";

export function AssigneeMultiSelect({
  members,
  selectedIds,
  onChange,
}: {
  members: ProjectMember[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");

  const selected = useMemo(
    () => members.filter((m) => selectedIds.includes(m.id)),
    [members, selectedIds],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q),
    );
  }, [members, filter]);

  const toggle = (id: string) => {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  };

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="w-full justify-between gap-1.5 font-normal">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Users className="h-3.5 w-3.5 opacity-70" />
              {selected.length === 0 ? "Unassigned" : `${selected.length} assigned`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search members…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
          <div className="max-h-[260px] overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">No matches</p>
            ) : (
              filtered.map((m) => {
                const isSelected = selectedIds.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggle(m.id)}
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-muted/60",
                      isSelected && "bg-primary/8",
                    )}
                  >
                    <Check className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "text-primary" : "text-transparent")} />
                    <UserAvatar name={m.name} image={m.image} className="h-6 w-6 text-[10px]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{m.name ?? m.email}</p>
                      {m.name && <p className="truncate text-[11px] text-muted-foreground">{m.email}</p>}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((m) => (
            <span
              key={m.id}
              className="inline-flex items-center gap-1 rounded-full bg-muted/70 py-0.5 pl-1 pr-2 text-[12px]"
            >
              <UserAvatar name={m.name} image={m.image} className="h-4 w-4 text-[8px]" />
              <span className="max-w-[140px] truncate">{m.name ?? m.email}</span>
              <button
                type="button"
                onClick={() => toggle(m.id)}
                className="text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${m.name ?? m.email}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
