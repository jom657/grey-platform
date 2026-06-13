"use client";

// Generic searchable multi-select list. Keeps each call site's own row
// markup (avatars, emails, dept badges, …) via a render prop, while
// centralizing the search box + filtering so the behavior is identical
// everywhere. The search box only appears once the list is long enough to
// warrant it (see `searchThreshold`) so small pickers stay uncluttered.

import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface SearchableCheckboxListProps<T> {
  items: T[];
  /** Stable key for each row. */
  getKey: (item: T) => string;
  /** Return true when `item` matches the lowercased search query. */
  filter: (item: T, query: string) => boolean;
  /** Renders a single row. The wrapper supplies the key. */
  renderItem: (item: T) => ReactNode;
  placeholder?: string;
  /** Shown when there are no items at all. */
  emptyText?: string;
  /** Shown when items exist but none match the query. */
  noMatchText?: string;
  /** Classes for the scroll container. */
  listClassName?: string;
  /** Classes for the outer wrapper (e.g. flex-fill layouts). */
  className?: string;
  /** Show the search box only when items.length >= this. */
  searchThreshold?: number;
}

export function SearchableCheckboxList<T>({
  items,
  getKey,
  filter,
  renderItem,
  placeholder = "Search…",
  emptyText = "Nothing available",
  noMatchText = "No matches",
  listClassName,
  className,
  searchThreshold = 8,
}: SearchableCheckboxListProps<T>) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => filter(item, q));
  }, [items, query, filter]);

  if (items.length === 0) {
    return (
      <p className="py-2 text-center text-sm text-muted-foreground">{emptyText}</p>
    );
  }

  const showSearch = items.length >= searchThreshold;

  return (
    <div className={cn("space-y-2", className)}>
      {showSearch && (
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="h-8 pl-8 text-sm"
          />
        </div>
      )}
      <div className={cn("max-h-[260px] space-y-1 overflow-y-auto", listClassName)}>
        {filtered.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">
            {noMatchText}
          </p>
        ) : (
          filtered.map((item) => (
            <div key={getKey(item)}>{renderItem(item)}</div>
          ))
        )}
      </div>
    </div>
  );
}
