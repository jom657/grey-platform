"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  Plus,
  Search,
  Link2,
  CircleDollarSign,
  Users,
  Plug,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isPayingCoarse } from "@/lib/clients/coarse-billing";
import { ClientsTable } from "./ClientsTable";
import { ClientEditSheet } from "./ClientEditSheet";
import { ClientBrainSheet } from "./ClientBrainSheet";
import { CreateProjectModal } from "@/components/project/create-project-modal";
import type {
  ClientAccountWithProject,
  HubProjectOption,
} from "@/actions/clients";

type StatusFilter = "all" | "active" | "archived";
type LinkFilter = "all" | "linked" | "unlinked";

/** True when the client has at least one connected marketing platform. */
function hasIntegrations(c: ClientAccountWithProject): boolean {
  return [
    c.gaId,
    c.googleAdsId,
    c.fbAccountId,
    c.lsaCustomerId,
    c.ghlLocationId,
    c.geogrids || c.geogridLinks,
    c.adviceLocalLink,
  ].some((v) => !!v?.toString().trim());
}

export function ClientsAdminView({
  clients: initialClients,
  projectOptions,
  agencies,
  defaultAgencyId,
  isAdmin,
}: {
  clients: ClientAccountWithProject[];
  projectOptions: HubProjectOption[];
  agencies: { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" }[];
  defaultAgencyId: string | null;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [clients, setClients] = useState(initialClients);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [link, setLink] = useState<LinkFilter>("all");
  const [connected, setConnected] = useState<"all" | "has">("all");
  const [paying, setPaying] = useState<"all" | "yes">("all");

  const stats = useMemo(() => {
    let active = 0;
    let linked = 0;
    let paying = 0;
    let connected = 0;
    for (const c of clients) {
      if (c.status === "ACTIVE") active++;
      if (c.linkedProject) linked++;
      if (isPayingCoarse(c.billingStatusCoarse)) paying++;
      if (hasIntegrations(c)) connected++;
    }
    return { total: clients.length, active, linked, paying, connected };
  }, [clients]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<"edit" | "create">("edit");
  const [selected, setSelected] = useState<ClientAccountWithProject | null>(null);
  const [createProjectFor, setCreateProjectFor] = useState<{
    id: string;
    businessName: string;
  } | null>(null);
  const [aiCtxOpen, setAiCtxOpen] = useState(false);
  const [aiCtxClient, setAiCtxClient] = useState<ClientAccountWithProject | null>(null);

  const refresh = () => startTransition(() => router.refresh());

  // "/" focuses the search (unless already typing in a field).
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (e.key === "/" && tag !== "input" && tag !== "textarea") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return clients.filter((c) => {
      if (status === "active" && c.status !== "ACTIVE") return false;
      if (status === "archived" && c.status === "ACTIVE") return false;
      if (link === "linked" && !c.linkedProject) return false;
      if (link === "unlinked" && c.linkedProject) return false;
      if (connected === "has" && !hasIntegrations(c)) return false;
      if (paying === "yes" && !isPayingCoarse(c.billingStatusCoarse)) return false;
      if (!q) return true;
      return (
        c.businessName.toLowerCase().includes(q) ||
        (c.contactName ?? "").toLowerCase().includes(q) ||
        (c.website ?? "").toLowerCase().includes(q)
      );
    });
  }, [clients, filter, status, link, connected, paying]);

  const resetTileFilters = () => {
    setStatus("all");
    setLink("all");
    setConnected("all");
    setPaying("all");
  };
  const allClear =
    status === "all" && link === "all" && connected === "all" && paying === "all";

  const onEdit = (c: ClientAccountWithProject) => {
    setSheetMode("edit");
    setSelected(c);
    setSheetOpen(true);
  };

  const onEditAiContext = (c: ClientAccountWithProject) => {
    setAiCtxClient(c);
    setAiCtxOpen(true);
  };

  const onCreate = () => {
    setSheetMode("create");
    setSelected(null);
    setSheetOpen(true);
  };

  const onSaved = (saved: ClientAccountWithProject) => {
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
    <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/20 shrink-0">
            <Building2 className="h-5 w-5 text-primary" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[26px] font-bold tracking-tight leading-none">
              Clients
            </h1>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              The central record shared by Projects &amp; Analytics.
            </p>
          </div>
        </div>
        <Button onClick={onCreate} className="gap-1.5 shadow-sm">
          <Plus className="h-4 w-4" /> New client
        </Button>
      </div>

      {/* Stat tiles — click to filter */}
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatTile
          icon={Users}
          label="Total clients"
          value={stats.total}
          accent="primary"
          active={allClear}
          onClick={resetTileFilters}
        />
        <StatTile
          icon={Building2}
          label="Active"
          value={stats.active}
          accent="emerald"
          active={status === "active"}
          onClick={() => setStatus(status === "active" ? "all" : "active")}
        />
        <StatTile
          icon={Link2}
          label="Linked to project"
          value={stats.linked}
          accent="sky"
          active={link === "linked"}
          onClick={() => setLink(link === "linked" ? "all" : "linked")}
        />
        <StatTile
          icon={Plug}
          label="Integrations"
          value={stats.connected}
          accent="violet"
          active={connected === "has"}
          onClick={() => setConnected(connected === "has" ? "all" : "has")}
        />
        <StatTile
          icon={CircleDollarSign}
          label="Paying"
          value={stats.paying}
          accent="amber"
          active={paying === "yes"}
          onClick={() => setPaying(paying === "yes" ? "all" : "yes")}
        />
      </div>

      {/* Toolbar */}
      <div className="mt-6 flex items-center gap-2.5 flex-wrap">
        <div className="group relative flex-1 min-w-[260px] max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70 transition-colors group-focus-within:text-primary pointer-events-none" />
          <input
            ref={searchRef}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search by business, contact, or website…"
            className="w-full rounded-xl border border-border/60 bg-card/50 pl-10 pr-11 h-10 text-[13px] outline-none transition-all placeholder:text-muted-foreground/70 focus:border-primary/50 focus:bg-card/70 focus:ring-4 focus:ring-primary/10"
          />
          {filter ? (
            <button
              type="button"
              onClick={() => setFilter("")}
              title="Clear"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/70 hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 hidden sm:flex h-5 w-5 items-center justify-center rounded-[5px] border border-border/60 bg-muted/30 text-[11px] font-medium text-muted-foreground/70 pointer-events-none">
              /
            </kbd>
          )}
        </div>

        <SegPills
          label="Status"
          value={status}
          onChange={(v) => setStatus(v as StatusFilter)}
          options={[
            { value: "all", label: "All" },
            { value: "active", label: "Active" },
            { value: "archived", label: "Cancelled" },
          ]}
        />
        <SegPills
          label="Link"
          value={link}
          onChange={(v) => setLink(v as LinkFilter)}
          options={[
            { value: "all", label: "All" },
            { value: "linked", label: "Linked" },
            { value: "unlinked", label: "Unlinked" },
          ]}
        />

        <span className="ml-auto inline-flex items-center rounded-full border border-border/60 bg-card/40 px-2.5 py-1 text-[11.5px] text-muted-foreground tabular-nums">
          {filtered.length}
          <span className="text-muted-foreground/40 mx-1">/</span>
          {clients.length}
        </span>
      </div>

      {/* List */}
      <div className="mt-4">
        <ClientsTable
          clients={filtered}
          projectOptions={projectOptions}
          onEdit={onEdit}
          onEditAiContext={onEditAiContext}
          onRefresh={refresh}
          onCreateProject={(c) =>
            setCreateProjectFor({ id: c.id, businessName: c.businessName })
          }
          isAdmin={isAdmin}
        />
      </div>

      <ClientEditSheet
        agencies={agencies}
        defaultAgencyId={defaultAgencyId}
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

      <ClientBrainSheet
        open={aiCtxOpen}
        clientId={aiCtxClient?.id ?? null}
        businessName={aiCtxClient?.businessName ?? ""}
        onOpenChange={setAiCtxOpen}
        onSaved={refresh}
      />

      <CreateProjectModal
        hideTrigger
        presetClient={createProjectFor ?? undefined}
        open={!!createProjectFor}
        onOpenChange={(o) => {
          if (!o) {
            setCreateProjectFor(null);
            refresh();
          }
        }}
      />
    </div>
  );
}

const ACCENT: Record<
  string,
  { text: string; glow: string; plate: string; ring: string }
> = {
  primary: { text: "text-primary", glow: "bg-primary/20", plate: "bg-primary/12 ring-primary/25", ring: "ring-primary/50" },
  emerald: { text: "text-emerald-400", glow: "bg-emerald-500/20", plate: "bg-emerald-500/12 ring-emerald-500/25", ring: "ring-emerald-500/50" },
  sky: { text: "text-sky-400", glow: "bg-sky-500/20", plate: "bg-sky-500/12 ring-sky-500/25", ring: "ring-sky-500/50" },
  violet: { text: "text-violet-400", glow: "bg-violet-500/20", plate: "bg-violet-500/12 ring-violet-500/25", ring: "ring-violet-500/50" },
  amber: { text: "text-amber-400", glow: "bg-amber-500/20", plate: "bg-amber-500/12 ring-amber-500/25", ring: "ring-amber-500/50" },
};

function StatTile({
  icon: Icon,
  label,
  value,
  accent,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  accent: keyof typeof ACCENT | string;
  active?: boolean;
  onClick?: () => void;
}) {
  const a = ACCENT[accent] ?? ACCENT.primary;
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Filter: ${label}`}
      className={cn(
        "group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-card/70 to-card/20 px-4 py-4 text-left transition-all",
        active
          ? cn("border-transparent ring-2 ring-inset", a.ring)
          : "border-border/60 hover:border-border"
      )}
    >
      <div
        className={cn(
          "pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl transition-opacity",
          a.glow,
          active ? "opacity-80" : "opacity-40 group-hover:opacity-70"
        )}
      />
      <div className="relative flex items-center gap-3">
        <div
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
            a.plate
          )}
        >
          <Icon className={cn("h-[18px] w-[18px]", a.text)} />
        </div>
        <div className="min-w-0">
          <div className="text-[26px] font-semibold tabular-nums leading-none tracking-tight">
            {value}
          </div>
          <div className="mt-1.5 text-[10px] uppercase tracking-wide text-muted-foreground truncate">
            {label}
          </div>
        </div>
      </div>
    </button>
  );
}

function SegPills({
  label,
  value,
  onChange,
  options,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="inline-flex items-center gap-2">
      {label && (
        <span className="hidden lg:inline text-[10px] uppercase tracking-wider text-muted-foreground/50">
          {label}
        </span>
      )}
      <div className="inline-flex items-center rounded-xl border border-border/60 bg-card/50 p-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-[12px] font-medium transition-all",
              value === o.value
                ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
