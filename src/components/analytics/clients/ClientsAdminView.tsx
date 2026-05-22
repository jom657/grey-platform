"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Sparkles } from "lucide-react";
import { AnalyticsCard } from "@/components/analytics/AnalyticsCard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ClientsTable } from "./ClientsTable";
import { ClientEditSheet } from "./ClientEditSheet";
import type {
  ClientWithProject,
  ProjectOption,
} from "@/actions/analytics-clients";

type StatusFilter = "all" | "active" | "inactive";
type LinkFilter = "all" | "linked" | "unlinked";

export function ClientsAdminView({
  clients: initialClients,
  projectOptions,
}: {
  clients: ClientWithProject[];
  projectOptions: ProjectOption[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [clients, setClients] = useState(initialClients);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [link, setLink] = useState<LinkFilter>("all");

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let linked = 0;
    let unlinked = 0;
    for (const c of clients) {
      if (c.client_status) active++;
      else inactive++;
      if (c.linkedProject) linked++;
      else unlinked++;
    }
    return { all: clients.length, active, inactive, linked, unlinked };
  }, [clients]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<"edit" | "create">("edit");
  const [selected, setSelected] = useState<ClientWithProject | null>(null);

  const refresh = () => startTransition(() => router.refresh());

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return clients.filter((c) => {
      if (status === "active" && !c.client_status) return false;
      if (status === "inactive" && c.client_status) return false;
      if (link === "linked" && !c.linkedProject) return false;
      if (link === "unlinked" && c.linkedProject) return false;
      if (!q) return true;
      return (
        (c.business_name ?? "").toLowerCase().includes(q) ||
        (c.client_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [clients, filter, status, link]);

  const onEdit = (c: ClientWithProject) => {
    setSheetMode("edit");
    setSelected(c);
    setSheetOpen(true);
  };

  const onCreate = () => {
    setSheetMode("create");
    setSelected(null);
    setSheetOpen(true);
  };

  const onSaved = (saved: ClientWithProject) => {
    setClients((prev) => {
      const idx = prev.findIndex((c) => c.id === saved.id);
      if (idx === -1) return [saved, ...prev];
      const next = [...prev];
      next[idx] = saved;
      return next;
    });
    if (sheetMode === "create") {
      setSheetMode("edit");
      setSelected(saved);
    } else {
      setSelected(saved);
    }
    refresh();
  };

  return (
    <div className="px-4 sm:px-6 py-6">
      <AnalyticsCard variant="elevated" accent="primary">
        <div className="px-5 pt-5 pb-3 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5" /> Analytics
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Clients</h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {clients.length} client{clients.length === 1 ? "" : "s"} in the
              magnet DB.
            </p>
          </div>
          <Button onClick={onCreate} className="gap-1.5">
            <Plus className="h-4 w-4" /> New client
          </Button>
        </div>

        <div className="px-5 pb-4 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 rounded-md border border-border/60 bg-card/40 px-3 py-1.5 min-w-[260px]">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search business name…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </div>
          <FilterGroup
            label="Status"
            value={status}
            onChange={(v) => setStatus(v as StatusFilter)}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "active", label: "Active", count: counts.active },
              { value: "inactive", label: "Inactive", count: counts.inactive },
            ]}
          />
          <FilterGroup
            label="Project"
            value={link}
            onChange={(v) => setLink(v as LinkFilter)}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "linked", label: "Linked", count: counts.linked },
              { value: "unlinked", label: "Unlinked", count: counts.unlinked },
            ]}
          />
          <div className="ml-auto text-[12px] text-muted-foreground">
            Showing {filtered.length} of {clients.length}
          </div>
        </div>

        <div className="px-2 pb-5">
          <ClientsTable
            clients={filtered}
            projectOptions={projectOptions}
            onEdit={onEdit}
            onRefresh={refresh}
          />
        </div>
      </AnalyticsCard>

      <ClientEditSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        mode={sheetMode}
        client={selected}
        onSaved={onSaved}
        onDeleted={(id) => {
          setClients((prev) => prev.filter((c) => c.id !== id));
          setSelected(null);
          refresh();
        }}
      />
    </div>
  );
}

function FilterGroup({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; count: number }[];
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
        {label}
      </span>
      <div className="flex items-center gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "px-2.5 py-1 rounded-md text-[12px] inline-flex items-center gap-1.5 transition-colors",
              value === o.value
                ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25"
                : "text-muted-foreground hover:bg-muted/50"
            )}
          >
            {o.label}
            <span
              className={cn(
                "tabular-nums text-[10px] px-1 rounded",
                value === o.value
                  ? "bg-primary/20 text-primary"
                  : "bg-muted/40 text-muted-foreground/80"
              )}
            >
              {o.count}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
