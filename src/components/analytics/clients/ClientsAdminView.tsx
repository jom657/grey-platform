"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Plus,
  Search,
  Users,
  Plug,
  Sparkles,
  Loader2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { fillClientBrainsFromWebsite } from "@/actions/clients";
import { fillPortalClientBrainsFromWebsite } from "@/actions/portal-brain";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  CLIENTS_STATUS_OPTIONS,
  CLIENTS_STAT_TILES,
  PORTAL_ADD_FROM_GOOGLE_HREF,
  type ClientsHost,
} from "./clients-page-config";
import { ClientsTable } from "./ClientsTable";
import { ClientEditSheet } from "./ClientEditSheet";
import { ClientBrainSheet } from "./ClientBrainSheet";
import { AgentChatSheet } from "@/components/agency-agents/AgentChatSheet";
import type { ClientAccountWithProject } from "@/actions/clients";
import type { AgentViewer } from "@/components/agency-agents/chat-state";
import { clientIntegrations } from "@/lib/clients/integrations";

type StatusFilter = "all" | "active" | "archived";

/** True when the client has at least one connected marketing platform. */
const tileLabel = (key: (typeof CLIENTS_STAT_TILES)[number]["key"]) =>
  CLIENTS_STAT_TILES.find((t) => t.key === key)?.label ?? key;

function hasIntegrations(c: ClientAccountWithProject): boolean {
  return clientIntegrations(c).length > 0;
}

export function ClientsAdminView({
  clients: initialClients,
  agencies = [],
  defaultAgencyId = null,
  host = "team",
  viewer = host === "team" ? "team" : "agency",
  readOnly = false,
  inPortal = false,
  aiAgents = {},
}: {
  clients: ClientAccountWithProject[];
  /** Team only: the portal's agency is the session's. */
  agencies?: { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" }[];
  defaultAgencyId?: string | null;
  host?: ClientsHost;
  /** Who is looking, for the AI agent's chat. Pass "team" for a team user on the agency's table (`host` "portal"). */
  viewer?: AgentViewer;
  /** A read-only team MEMBER in the agency's portal: no New client or Add from Google (their writes go through requirePortalWrite, which refuses them). */
  readOnly?: boolean;
  /** The team's table inside the agency's portal: client rows open the portal client page. */
  inPortal?: boolean;
  /** Whether this viewer has the AI agent, by agency id (agentAvailable, computed on the server). Off everywhere hides "Chat with AI". */
  aiAgents?: Record<string, boolean>;
}) {
  const portal = host === "portal";
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [clients, setClients] = useState(initialClients);
  // New rows from the server (router.refresh, an agency switch) replace the local copy; the copy
  // only exists so a saved edit shows before the refresh lands. Without this the table kept the
  // first list it got: after switching agency it listed the previous agency's clients.
  const [rowsFrom, setRowsFrom] = useState(initialClients);
  if (rowsFrom !== initialClients) {
    setRowsFrom(initialClients);
    setClients(initialClients);
  }
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [connected, setConnected] = useState<"all" | "has">("all");

  const stats = useMemo(() => {
    let active = 0;
    let connected = 0;
    for (const c of clients) {
      if (c.status === "ACTIVE") active++;
      if (hasIntegrations(c)) connected++;
    }
    return { total: clients.length, active, connected };
  }, [clients]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<"edit" | "create">("edit");
  const [selected, setSelected] = useState<ClientAccountWithProject | null>(null);
  const [aiCtxOpen, setAiCtxOpen] = useState(false);
  const [aiCtxClient, setAiCtxClient] = useState<ClientAccountWithProject | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatClient, setChatClient] = useState<ClientAccountWithProject | null>(null);
  const anyAgent = Object.values(aiAgents).some(Boolean);

  const refresh = () => startTransition(() => router.refresh());

  // Bulk "Draft Brains from websites": one client per request, in order (each takes minutes).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmFill, setConfirmFill] = useState(false);
  const [fillProgress, setFillProgress] = useState<{ i: number; n: number } | null>(null);
  const bulkAllowed = !readOnly;
  const pickedClients = clients.filter((c) => picked.has(c.id));

  const runBulkFill = async () => {
    setConfirmFill(false);
    const targets = pickedClients;
    const n = targets.length;
    if (!n || fillProgress) return;
    let filled = 0;
    let refused: string | null = null;
    const skipped: string[] = [];
    for (let i = 0; i < n; i++) {
      setFillProgress({ i: i + 1, n });
      const c = targets[i];
      try {
        const res = portal
          ? await fillPortalClientBrainsFromWebsite([c.id])
          : await fillClientBrainsFromWebsite([c.id]);
        if ("error" in res) {
          // A refused run (preview, signed out) would refuse every client; stop here.
          refused = res.error;
          break;
        }
        filled += res.filled.length;
        for (const s of res.skipped) skipped.push(`${c.businessName}: ${s.reason}`);
      } catch {
        // A thrown action (signed out, auth failure) would throw for every client too; stop here.
        refused = "Something went wrong. Please sign in again and retry.";
        break;
      }
    }
    setFillProgress(null);
    setPicked(new Set());
    if (refused) toast.error(refused);
    else if (filled === 0) toast.message("No Brains were drafted.");
    else toast.success(`Drafted ${filled} ${filled === 1 ? "Brain" : "Brains"}. Check the sections marked for review.`);
    if (skipped.length) toast.error(`Skipped ${skipped.length}: ${skipped.join("; ")}`, { duration: 15000 });
    refresh();
  };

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
      if (connected === "has" && !hasIntegrations(c)) return false;
      if (!q) return true;
      return (
        c.businessName.toLowerCase().includes(q) ||
        (c.contactName ?? "").toLowerCase().includes(q) ||
        (c.website ?? "").toLowerCase().includes(q)
      );
    });
  }, [clients, filter, status, connected]);

  const resetTileFilters = () => {
    setStatus("all");
    setConnected("all");
  };
  const allClear = status === "all" && connected === "all";

  const onEdit = (c: ClientAccountWithProject) => {
    setSheetMode("edit");
    setSelected(c);
    setSheetOpen(true);
  };

  const onEditAiContext = (c: ClientAccountWithProject) => {
    setAiCtxClient(c);
    setAiCtxOpen(true);
  };

  // In the portal (the agency's own table, or the team's inside it) the chat opens here. The team's
  // all-agencies table opens the client page in that agency's portal, which opens the chat.
  const onChatWithAi = (c: ClientAccountWithProject) => {
    if (!aiAgents[c.agencyId]) {
      toast.message("AI agents are off for this agency.");
      return;
    }
    if (portal || inPortal) {
      setChatClient(c);
      setChatOpen(true);
      return;
    }
    router.push(`/admin/agencies/${encodeURIComponent(c.agencyId)}/clients/${encodeURIComponent(c.id)}?agents=1`);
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
              {portal
                ? "Your clients and the accounts their reports come from."
                : "The central record shared by Projects & Analytics."}
            </p>
          </div>
        </div>
        {!readOnly && (
        <div className="flex items-center gap-2">
          {portal && (
            <Link href={PORTAL_ADD_FROM_GOOGLE_HREF} className={cn(buttonVariants({ variant: "outline" }), "gap-1.5")}>
              Add from Google
            </Link>
          )}
          <Button onClick={onCreate} className="gap-1.5 shadow-sm">
            <Plus className="h-4 w-4" /> New client
          </Button>
        </div>
        )}
      </div>

      {/* Stat tiles — click to filter */}
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
        <StatTile
          icon={Users}
          label={tileLabel("total")}
          value={stats.total}
          accent="primary"
          active={allClear}
          onClick={resetTileFilters}
        />
        <StatTile
          icon={Building2}
          label={tileLabel("active")}
          value={stats.active}
          accent="emerald"
          active={status === "active"}
          onClick={() => setStatus(status === "active" ? "all" : "active")}
        />
        <StatTile
          icon={Plug}
          label={tileLabel("integrations")}
          value={stats.connected}
          accent="violet"
          active={connected === "has"}
          onClick={() => setConnected(connected === "has" ? "all" : "has")}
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
          options={CLIENTS_STATUS_OPTIONS}
        />

        {bulkAllowed && (picked.size > 0 || fillProgress) && (
          <Button
            variant="outline"
            className="gap-1.5"
            disabled={!!fillProgress}
            onClick={() => setConfirmFill(true)}
          >
            {fillProgress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {fillProgress
              ? `Drafting ${fillProgress.i} of ${fillProgress.n}…`
              : `Draft Brains from websites (${picked.size})`}
          </Button>
        )}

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
          onEdit={onEdit}
          onEditAiContext={onEditAiContext}
          onChatWithAi={anyAgent ? onChatWithAi : undefined}
          host={host}
          inPortal={inPortal}
          selectedIds={bulkAllowed ? picked : undefined}
          onToggle={
            bulkAllowed
              ? (id) =>
                  setPicked((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(id)) next.add(id);
                    return next;
                  })
              : undefined
          }
          onToggleAll={
            bulkAllowed
              ? (checked) => setPicked(checked ? new Set(filtered.map((c) => c.id)) : new Set())
              : undefined
          }
        />
      </div>

      <ClientEditSheet
        host={host}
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

      <AlertDialog open={confirmFill} onOpenChange={setConfirmFill}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Draft Brains from websites?</AlertDialogTitle>
            <AlertDialogDescription>
              Claude will read the websites of {pickedClients.length} {pickedClients.length === 1 ? "client" : "clients"} and
              draft their empty Brain sections. This may take a few minutes per client. Filled sections are left as they are,
              and drafted ones are marked for review.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={runBulkFill}>Start</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ClientBrainSheet
        host={host}
        open={aiCtxOpen}
        clientId={aiCtxClient?.id ?? null}
        businessName={aiCtxClient?.businessName ?? ""}
        onOpenChange={setAiCtxOpen}
        onSaved={refresh}
      />

      {chatClient && (
        <AgentChatSheet
          key={chatClient.id}
          open={chatOpen}
          onOpenChange={setChatOpen}
          clientAccountId={chatClient.id}
          businessName={chatClient.businessName}
          available={aiAgents[chatClient.agencyId] ?? false}
          viewer={viewer}
          canWrite={!readOnly}
        />
      )}
    </div>
  );
}

const ACCENT: Record<
  string,
  { text: string; glow: string; plate: string; ring: string }
> = {
  primary: { text: "text-primary", glow: "bg-primary/20", plate: "bg-primary/12 ring-primary/25", ring: "ring-primary/50" },
  emerald: { text: "text-emerald-400", glow: "bg-emerald-500/20", plate: "bg-emerald-500/12 ring-emerald-500/25", ring: "ring-emerald-500/50" },
  violet: { text: "text-violet-400", glow: "bg-violet-500/20", plate: "bg-violet-500/12 ring-violet-500/25", ring: "ring-violet-500/50" },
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
  options: readonly { value: string; label: string }[];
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
