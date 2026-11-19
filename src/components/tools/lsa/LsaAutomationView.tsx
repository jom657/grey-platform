"use client";

import {
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ComponentType,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  Radio,
  Settings2,
  Plus,
  X,
  Clock,
  Bell,
  MessageSquareText,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Zap,
  Star,
  Info,
  Search,
  ChevronRight,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getLsaConfig,
  upsertLsaConfig,
  toggleLsaAutomation,
  markClientLsaRead,
  listClientLsaLeads,
  getClientLsaLeadThread,
  reconcileClientLsaMessages,
  sendClientLsaReply,
  markClientLsaLead,
  submitClientLsaFeedback,
  reconcileAllActiveLsa,
  getLsaSchedulerDiagnostics,
  runLsaAutoFetchNow,
  analyzeClientLsaLeads,
  listClientLsaProposals,
  submitClientLsaRating,
  dismissClientLsaProposal,
  sendClientLsaWeeklyReportNow,
  type LsaAccountView,
  type LsaConfigInput,
  type AutoRateProposal,
} from "@/actions/lsa-automation";
import Link from "next/link";
import { LsaPanel, LeadAvatar } from "@/components/lsa/lsa-ui";
import { LsaInboxView } from "@/components/lsa/LsaInboxView";

type Followup = { delayMinutes: number; template: string };

/** Small info "?" with a tooltip — used to explain a field or control. */
function InfoHint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          aria-label="More info"
          className="inline-flex text-muted-foreground/50 hover:text-muted-foreground transition-colors"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-[11.5px] leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/** Compact icon button for a table row action, with an explanatory tooltip. */
function IconAction({
  icon: Icon,
  label,
  tip,
  onClick,
  badge,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  tip: string;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/50 hover:border-border transition-colors"
        >
          <Icon className="h-4 w-4" />
          {badge != null && badge > 0 && (
            <span className="absolute -top-1.5 -right-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold leading-none text-white tabular-nums">
              {badge}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent className="text-[11.5px]">{tip}</TooltipContent>
    </Tooltip>
  );
}

/** Human description of the Auto-Rate intensity level, shown live under the slider. */
function intensityDescriptor(s: number): { name: string; desc: string } {
  if (s <= 20)
    return {
      name: "Always positive",
      desc: "Almost never disputes — only blatant spam is rated BAD.",
    };
  if (s <= 40)
    return {
      name: "Mostly positive",
      desc: "Gives leads the benefit of the doubt; rates BAD only when clearly invalid (obvious spam, plainly out of area).",
    };
  if (s <= 60)
    return {
      name: "Balanced",
      desc: "Reviews each conversation like a real manager — weighs customer intent, service fit, and location before rating.",
    };
  if (s <= 80)
    return {
      name: "Mostly negative",
      desc: "Leans toward disputing. A lead that only sends a first message and doesn't clearly match your service or area is rated BAD.",
    };
  return {
    name: "Always negative",
    desc: "Aggressively disputes anything that isn't an obvious, in-area, in-service prospect.",
  };
}

function IntensityDescription({ value }: { value: number }) {
  const d = intensityDescriptor(value);
  return (
    <div className="mt-2 rounded-lg bg-muted/40 px-3 py-2">
      <p className="text-[11.5px] font-medium">
        {d.name} <span className="text-muted-foreground font-normal">(selected)</span>
      </p>
      <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{d.desc}</p>
    </div>
  );
}

/** Plain-language "what this tab does + impact" callout at the top of a tab. */
function TabIntro({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5">
      <Info className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
      <p className="text-[12px] leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div
      className={`analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <span className="flex items-center gap-1.5 text-[12.5px]">
        {label}
        {hint && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`${label} — details`}
                className="text-muted-foreground/60 transition-colors hover:text-muted-foreground"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px] text-left leading-relaxed">
              {hint}
            </TooltipContent>
          </Tooltip>
        )}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

type LsaListFilter = "all" | "active" | "ready" | "setup";

/** GBP-style summary band: hero total on the left, a proportion bar + three
 *  breakdown cards on the right. The three cards are mutually exclusive and add
 *  up to the total, and each one (plus the hero) filters the accounts table. */
function LsaSummaryBand({
  total,
  active,
  ready,
  setup,
  filter,
  onFilter,
}: {
  total: number;
  active: number;
  ready: number;
  setup: number;
  filter: LsaListFilter;
  onFilter: (f: LsaListFilter) => void;
}) {
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  const parts = [
    { key: "active", label: "Active", sub: "auto-reply on", value: active, dot: "bg-emerald-500", bar: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
    { key: "ready", label: "Ready", sub: "configured, off", value: ready, dot: "bg-blue-500", bar: "bg-blue-500", text: "text-blue-600 dark:text-blue-400" },
    { key: "setup", label: "Setup needed", sub: "not configured", value: setup, dot: "bg-amber-500", bar: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" },
  ] as const;

  return (
    <LsaPanel bodyClassName="p-5 sm:p-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(190px,auto)_1fr] lg:gap-10 lg:items-center">
        {/* Hero — total accounts; click to clear the filter */}
        <button
          type="button"
          onClick={() => onFilter("all")}
          aria-pressed={filter === "all"}
          title="Show all accounts"
          className={`-m-2 flex items-center gap-4 rounded-2xl p-2 text-left transition-colors ${
            filter === "all" ? "" : "hover:bg-muted/20"
          }`}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
            <Radio className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <p className="text-[42px] font-bold tabular-nums leading-none tracking-tight">{total}</p>
            <p className="mt-1.5 text-[12px] text-muted-foreground leading-snug">
              {filter === "all" ? "LSA accounts linked" : "Showing filtered · tap to reset"}
            </p>
          </div>
        </button>

        {/* Breakdown — the three cards always add up to the total */}
        <div className="space-y-3">
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted/40 ring-1 ring-inset ring-border/40">
            {parts.map(
              (p) =>
                p.value > 0 && (
                  <div key={p.key} className={p.bar} style={{ width: `${pct(p.value)}%` }} title={`${p.label}: ${p.value}`} />
                )
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            {parts.map((p) => {
              const selected = filter === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => onFilter(selected ? "all" : p.key)}
                  aria-pressed={selected}
                  title={`Filter: ${p.label}`}
                  className={`analytics-subcard rounded-xl border px-3.5 py-3 text-left transition-colors ${
                    selected
                      ? "border-emerald-500/50 bg-emerald-500/[0.06] ring-1 ring-inset ring-emerald-500/40"
                      : "border-border/60 hover:border-border hover:bg-muted/20"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full shrink-0 ${p.dot}`} />
                    <span className="text-[11px] font-medium text-muted-foreground truncate">{p.label}</span>
                  </div>
                  <p className={`mt-1.5 text-[24px] font-bold tabular-nums leading-none ${p.text}`}>{p.value}</p>
                  <p className="mt-1 text-[10.5px] text-muted-foreground/70 leading-tight">{p.sub}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </LsaPanel>
  );
}

/** Admin diagnostics: is prod configured, is the cron scheduler firing, and a
 *  button to run the real auto-fetch tick on demand (not Reconcile). */
function SchedulerDiagnostics() {
  const [diag, setDiag] = useState<Awaited<
    ReturnType<typeof getLsaSchedulerDiagnostics>
  > | null>(null);
  const [nowMs, setNowMs] = useState(0); // captured at load, not in render (purity)
  const [pending, start] = useTransition();
  const router = useRouter();

  const load = () => {
    void getLsaSchedulerDiagnostics()
      .then((d) => {
        setDiag(d);
        setNowMs(Date.now());
      })
      .catch(() => {});
  };
  useEffect(() => {
    load();
  }, []);

  function testNow() {
    start(async () => {
      const res = await runLsaAutoFetchNow();
      if ("error" in res) {
        toast.error(res.error);
      } else {
        toast.success(
          `Auto-fetch ran — sync ${res.sync.synced} synced/${res.sync.failed} failed · reply ${res.reply.ran} sent/${res.reply.failed} failed`
        );
        router.refresh();
      }
      load();
    });
  }

  const ago = (iso: string | null | undefined) => {
    if (!iso || !nowMs) return "never";
    const s = Math.round((nowMs - new Date(iso).getTime()) / 1000);
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    return `${Math.round(m / 60)}h ago`;
  };

  const sync = diag?.scheduler.jobs["lsa-sync"];
  const reply = diag?.scheduler.jobs["lsa-reply"];

  return (
    <LsaPanel bodyClassName="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            <Radio className="h-3.5 w-3.5" /> Auto-fetch status
          </p>
          {diag ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
              <span
                className={
                  diag.configured
                    ? "font-medium text-emerald-600 dark:text-emerald-400"
                    : "font-medium text-rose-600 dark:text-rose-400"
                }
              >
                {diag.configured
                  ? "Configured ✓"
                  : `Not configured — missing: ${diag.missingEnvVars.join(", ")}`}
              </span>
              <span className="text-muted-foreground">
                Scheduler booted {ago(diag.scheduler.startedAt)}
              </span>
              <span className="text-muted-foreground">
                Last sync tick:{" "}
                {sync ? `${ago(sync.lastRunAt)} · ${sync.detail ?? ""}${sync.ok ? "" : " ⚠"}` : "none yet"}
              </span>
              <span className="text-muted-foreground">
                Last reply tick:{" "}
                {reply ? `${ago(reply.lastRunAt)} · ${reply.detail ?? ""}${reply.ok ? "" : " ⚠"}` : "none yet"}
              </span>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground">Loading…</p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 shrink-0"
          disabled={pending}
          onClick={testNow}
          title="Run the real auto-fetch cron tick now (sync + reply) — not Reconcile"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
          Test auto-fetch
        </Button>
      </div>
    </LsaPanel>
  );
}

export function LsaAutomationView({ accounts }: { accounts: LsaAccountView[] }) {
  const [rows, setRows] = useState(accounts);
  const [tab, setTab] = useState<"active" | "inactive">("active");
  const inactiveCount = useMemo(() => rows.filter((r) => r.inactive).length, [rows]);
  // Rows on the current tab — the summary band, filters and table all use this.
  const tabRows = useMemo(
    () => rows.filter((r) => (tab === "inactive" ? r.inactive : !r.inactive)),
    [rows, tab]
  );
  const [editing, setEditing] = useState<LsaAccountView | null>(null);
  const [ratingFor, setRatingFor] = useState<LsaAccountView | null>(null);
  const [viewing, setViewing] = useState<LsaAccountView | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LsaListFilter>("all");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tabRows.filter((r) => {
      if (filter === "active" && !r.enabled) return false;
      if (filter === "ready" && !(r.hasConfig && !r.enabled)) return false;
      if (filter === "setup" && r.hasConfig) return false;
      if (!q) return true;
      return (
        r.businessName.toLowerCase().includes(q) ||
        r.lsaCustomerId.includes(q) ||
        (r.projectName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [tabRows, query, filter]);

  function onReconcileAll() {
    startTransition(async () => {
      const res = await reconcileAllActiveLsa();
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Reconciled ${res.clients} client${res.clients === 1 ? "" : "s"} · ${res.leads} leads` +
          (res.savedRecordings ? ` · ${res.savedRecordings} recording${res.savedRecordings === 1 ? "" : "s"} saved` : "") +
          (res.failed ? ` · ${res.failed} failed` : "")
      );
      router.refresh();
    });
  }

  const stats = useMemo(() => {
    const total = tabRows.length;
    const active = tabRows.filter((r) => r.enabled).length;
    const ready = tabRows.filter((r) => r.hasConfig && !r.enabled).length;
    const setup = tabRows.filter((r) => !r.hasConfig).length;
    return { total, active, ready, setup };
  }, [tabRows]);

  // Messages icon → quick-access modal (peek without leaving the list).
  function openMessages(row: LsaAccountView) {
    setViewing(row);
    if (row.unreadCount > 0) {
      setRows((rs) =>
        rs.map((r) => (r.lsaCustomerId === row.lsaCustomerId ? { ...r, unreadCount: 0 } : r))
      );
      void markClientLsaRead(row.lsaCustomerId);
    }
  }

  function onToggle(row: LsaAccountView, next: boolean) {
    startTransition(async () => {
      const res = await toggleLsaAutomation(row.lsaCustomerId, next);
      if ("error" in res) {
        toast.error(res.error);
      } else {
        setRows((rs) =>
          rs.map((r) =>
            r.lsaCustomerId === row.lsaCustomerId ? { ...r, enabled: next } : r
          )
        );
        toast.success(next ? "Automation enabled" : "Automation disabled");
      }
    });
  }

  return (
    <div className="space-y-5">
      {/* Summary band — click the hero or a card to filter the accounts list */}
      <LsaSummaryBand
        total={stats.total}
        active={stats.active}
        ready={stats.ready}
        setup={stats.setup}
        filter={filter}
        onFilter={setFilter}
      />

      <SchedulerDiagnostics />

      <LsaPanel>
        {/* Panel header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
              <Radio className="h-[17px] w-[17px]" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold tracking-tight">
                Local Services accounts
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Enable auto-reply per client and tune the reply + follow-up sequence.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 h-8"
            disabled={pending}
            onClick={onReconcileAll}
            title="Pull the latest leads live from Google for every active client"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
            Reconcile all
          </Button>
        </div>

        {inactiveCount > 0 && (
          <div className="px-5 pb-3 space-y-3">
            <Tabs
              value={tab}
              onValueChange={(v) => {
                setTab(v as "active" | "inactive");
                setFilter("all");
              }}
            >
              <TabsList>
                <TabsTrigger value="active" className="gap-1.5">
                  Active clients
                  <span className="text-muted-foreground tabular-nums">
                    {rows.length - inactiveCount}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="inactive" className="gap-1.5">
                  Inactive clients
                  <span className="text-muted-foreground tabular-nums">{inactiveCount}</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {tab === "inactive" && (
              <TabIntro>
                These clients are marked inactive but still have an LSA account
                linked. Nothing runs for them until you turn Auto-reply on here:
                then their leads sync and get replies like an active client&apos;s.
              </TabIntro>
            )}
          </div>
        )}

        {tabRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
              <Radio className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-semibold">No LSA accounts found</p>
              <p className="text-[12px] text-muted-foreground mt-1 max-w-sm">
                Link a Local Services customer ID to a client in Analytics, then
                it will show up here to configure.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Search */}
            <div className="px-5 pb-3">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search client, project, or LSA #…"
                  className="h-9 pl-9"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse">
                <thead>
                  <tr className="border-b border-border/50 [&>th]:h-10 [&>th]:px-5 [&>th]:text-left [&>th]:text-[11px] [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.08em] [&>th]:text-muted-foreground">
                    <th>Client</th>
                    <th>Project</th>
                    <th>
                      <span className="inline-flex items-center gap-1">
                        Status
                        <InfoHint text="Setup needed = not configured yet. Configured = ready but auto-reply is off. Active = auto-reply is on." />
                      </span>
                    </th>
                    <th className="!text-center">
                      <span className="inline-flex items-center gap-1">
                        Auto-reply
                        <InfoHint text="Turns automatic replies on/off for this client. You must Configure the client first." />
                      </span>
                    </th>
                    <th className="!text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-12 text-center text-[12.5px] text-muted-foreground"
                      >
                        {query
                          ? `No accounts match “${query}”.`
                          : filter === "active"
                            ? "No clients have auto-reply turned on yet."
                            : filter === "ready"
                              ? "No configured clients are currently off."
                              : filter === "setup"
                                ? "Every client has been configured."
                                : "No accounts."}
                      </td>
                    </tr>
                  ) : (
                    filtered.map((row) => (
                      <tr
                        key={row.lsaCustomerId}
                        className="group h-[64px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/25"
                      >
                        <td className="px-5">
                          <Link
                            href={`/tools/lsa/${row.lsaCustomerId}`}
                            className="flex items-center gap-3 min-w-0 group/name"
                          >
                            <LeadAvatar id={row.lsaCustomerId} name={row.businessName} />
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-semibold truncate leading-tight group-hover/name:text-emerald-600 dark:group-hover/name:text-emerald-400 transition-colors">
                                {row.businessName}
                              </div>
                              <div className="text-[11px] text-muted-foreground tabular-nums leading-tight mt-0.5">
                                LSA #{row.lsaCustomerId}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-5 text-[12.5px] text-muted-foreground truncate max-w-[220px]">
                          {row.projectName ?? "—"}
                        </td>
                        <td className="px-5">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex cursor-default">
                                <AccountStatusChip
                                  enabled={row.enabled}
                                  hasConfig={row.hasConfig}
                                />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[240px] text-[11.5px] leading-relaxed">
                              {!row.hasConfig
                                ? "Not set up yet — click the gear to configure the reply template, then flip Auto-reply on."
                                : row.enabled
                                  ? "Auto-reply is ON. New message leads get an instant reply and follow-ups until they respond."
                                  : "Configured but OFF. Flip the Auto-reply switch to start replying."}
                            </TooltipContent>
                          </Tooltip>
                        </td>
                        <td className="px-5">
                          <div className="flex items-center justify-center">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex">
                                  <Switch
                                    checked={row.enabled}
                                    disabled={pending || !row.hasConfig}
                                    onCheckedChange={(v) => onToggle(row, v)}
                                    aria-label="Toggle auto-reply"
                                  />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[240px] text-[11.5px] leading-relaxed">
                                {row.hasConfig
                                  ? "Turn automatic replies on or off for this client."
                                  : "Configure this client first, then you can turn auto-reply on."}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                        <td className="px-5">
                          <div className="flex justify-end gap-1.5">
                            <IconAction
                              icon={MessageSquare}
                              label="Messages"
                              tip="View this client's LSA message threads"
                              onClick={() => openMessages(row)}
                              badge={row.unreadCount}
                            />
                            <IconAction
                              icon={Star}
                              label="Auto-Rate"
                              tip="Review AI-proposed lead ratings and dispute bad leads for credit"
                              onClick={() => setRatingFor(row)}
                            />
                            <IconAction
                              icon={Settings2}
                              label={row.hasConfig ? "Edit" : "Configure"}
                              tip={
                                row.hasConfig
                                  ? "Edit the reply, follow-ups, auto-rate & alerts"
                                  : "Set up auto-reply for this client"
                              }
                              onClick={() => setEditing(row)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </LsaPanel>

      {editing && (
        <ConfigDialog
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() =>
            setRows((rs) =>
              rs.map((r) =>
                r.lsaCustomerId === editing.lsaCustomerId
                  ? { ...r, hasConfig: true }
                  : r
              )
            )
          }
        />
      )}

      {ratingFor && (
        <AutoRateDialog account={ratingFor} onClose={() => setRatingFor(null)} />
      )}

      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="w-[95vw] sm:max-w-[min(1100px,95vw)] max-h-[88vh] overflow-hidden gap-0">
            <DialogHeader className="pb-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
                    <MessageSquare className="h-[17px] w-[17px]" />
                  </div>
                  <div className="min-w-0">
                    <DialogTitle className="text-[16px] tracking-tight truncate">
                      {viewing.businessName} — messages
                    </DialogTitle>
                    <p className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                      LSA #{viewing.lsaCustomerId}
                    </p>
                  </div>
                </div>
                <Link
                  href={`/tools/lsa/${viewing.lsaCustomerId}`}
                  className="mr-8 inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400 hover:gap-1.5 transition-all shrink-0"
                >
                  Open full page
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </DialogHeader>
            <LsaInboxView
              loadLeads={() => listClientLsaLeads(viewing.lsaCustomerId)}
              loadThread={(leadId) => getClientLsaLeadThread(viewing.lsaCustomerId, leadId)}
              onRefresh={() => reconcileClientLsaMessages(viewing.lsaCustomerId)}
              actions={{
                onReply: (leadId, text) => sendClientLsaReply(viewing.lsaCustomerId, leadId, text),
                onMark: (leadId, status) => markClientLsaLead(viewing.lsaCustomerId, leadId, status),
                onFeedback: (leadId, rating) =>
                  submitClientLsaFeedback(viewing.lsaCustomerId, leadId, rating),
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function AccountStatusChip({
  enabled,
  hasConfig,
}: {
  enabled: boolean;
  hasConfig: boolean;
}) {
  const meta = enabled
    ? {
        label: "Active",
        chip: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25",
        dot: "bg-emerald-500",
      }
    : hasConfig
      ? {
          label: "Ready",
          chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-blue-500/25",
          dot: "bg-blue-500",
        }
      : {
          label: "Setup needed",
          chip: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25",
          dot: "bg-amber-500",
        };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset ${meta.chip}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

/* ---- Config dialog -------------------------------------------------- */

function SectionEyebrow({
  icon: Icon,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-600 dark:text-emerald-400">
        <Icon className="h-3.5 w-3.5" />
        {children}
      </p>
      <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/30 via-border/60 to-transparent" />
    </div>
  );
}

function ConfigDialog({
  account,
  onClose,
  onSaved,
}: {
  account: LsaAccountView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [initialTemplate, setInitialTemplate] = useState("");
  const [afterHoursTemplate, setAfterHours] = useState("");
  const [noPhoneTemplate, setNoPhone] = useState("");
  const [businessInfo, setBusinessInfo] = useState("");
  const [replyInstructions, setReplyInstructions] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [bhStart, setBhStart] = useState(9);
  const [bhEnd, setBhEnd] = useState(17);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [followups, setFollowups] = useState<Followup[]>([]);
  // Notifications — WhatsApp lead alerts
  const [waEnabled, setWaEnabled] = useState(false);
  const [waNewLead, setWaNewLead] = useState(false);
  const [waConsumerReply, setWaConsumerReply] = useState(false);
  const [waAutoReply, setWaAutoReply] = useState(false);
  const [waSequenceComplete, setWaSequenceComplete] = useState(false);
  // Auto-Rate (persist-only)
  const [rateInstructions, setRateInstructions] = useState("");
  const [sensitivity, setSensitivity] = useState(50);
  const [rateMessageAnalysis, setRateMessageAnalysis] = useState(true);
  const [rateCallAnalysis, setRateCallAnalysis] = useState(false);
  const [callTranscription, setCallTranscription] = useState(false);
  const [autoRateEnabled, setAutoRateEnabled] = useState(false);
  const [autoRateAutoSubmit, setAutoRateAutoSubmit] = useState(false);
  // Notifications — weekly WhatsApp report
  const [weeklyReportEnabled, setWeeklyReportEnabled] = useState(false);
  // Google dashboard sync (pilot) — push Booked/Archive to LSA
  const [portalSyncEnabled, setPortalSyncEnabled] = useState(false);
  const [pending, startTransition] = useTransition();
  const [sendingReport, startSendReport] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const cfg = await getLsaConfig(account.lsaCustomerId);
      if (cfg) {
        setInitialTemplate(cfg.initialTemplate);
        setAfterHours(cfg.afterHoursTemplate ?? "");
        setNoPhone(cfg.noPhoneTemplate ?? "");
        setBusinessInfo(cfg.businessInfo ?? "");
        setReplyInstructions(cfg.replyInstructions ?? "");
        setTimezone(cfg.timezone);
        setAlertsEnabled(cfg.alertsEnabled);
        const bh = cfg.businessHours as { start?: number; end?: number } | null;
        if (bh && typeof bh.start === "number") setBhStart(bh.start);
        if (bh && typeof bh.end === "number") setBhEnd(bh.end);
        setFollowups(
          Array.isArray(cfg.followups) ? (cfg.followups as Followup[]) : []
        );
        const nw = (cfg.notifyWhatsapp ?? {}) as Record<string, boolean>;
        setWaEnabled(!!nw.enabled);
        setWaNewLead(!!nw.onNewLead);
        setWaConsumerReply(!!nw.onConsumerReply);
        setWaAutoReply(!!nw.onAutoReply);
        setWaSequenceComplete(!!nw.onSequenceComplete);
        setRateInstructions(cfg.rateInstructions ?? "");
        setSensitivity(typeof cfg.sensitivity === "number" ? cfg.sensitivity : 50);
        setRateMessageAnalysis(cfg.rateMessageAnalysis ?? true);
        setRateCallAnalysis(cfg.rateCallAnalysis ?? false);
        setCallTranscription(cfg.callTranscription ?? false);
        setAutoRateEnabled(cfg.autoRateEnabled ?? false);
        setAutoRateAutoSubmit(cfg.autoRateAutoSubmit ?? false);
        setWeeklyReportEnabled(cfg.weeklyReportEnabled ?? false);
        setPortalSyncEnabled(cfg.portalSyncEnabled ?? false);
      } else {
        setInitialTemplate(
          "Hi {name}, thanks for reaching out! When's a good time to talk?"
        );
      }
    });
  }, [account.lsaCustomerId]);

  function save() {
    const input: LsaConfigInput = {
      lsaCustomerId: account.lsaCustomerId,
      businessName: account.businessName,
      businessInfo,
      replyInstructions,
      initialTemplate,
      followups,
      afterHoursTemplate,
      noPhoneTemplate,
      businessHours: { start: clampHour(bhStart), end: clampHour(bhEnd) },
      timezone,
      alertsEnabled,
      notifyWhatsapp: {
        enabled: waEnabled,
        onNewLead: waNewLead,
        onConsumerReply: waConsumerReply,
        onAutoReply: waAutoReply,
        onSequenceComplete: waSequenceComplete,
      },
      rateInstructions,
      rateMessageAnalysis,
      rateCallAnalysis,
      callTranscription,
      autoRateEnabled,
      autoRateAutoSubmit,
      weeklyReportEnabled,
      portalSyncEnabled,
    };
    startTransition(async () => {
      const res = await upsertLsaConfig(input);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Configuration saved");
      onSaved();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-[min(900px,95vw)] max-h-[88vh] overflow-y-auto gap-0">
        <DialogHeader className="pb-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
              <Radio className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[16px] tracking-tight truncate">
                {account.businessName}
              </DialogTitle>
              <p className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                LSA #{account.lsaCustomerId}
              </p>
            </div>
          </div>
        </DialogHeader>

        <Tabs defaultValue="message" className="pt-4">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="message">Message Lead</TabsTrigger>
            <TabsTrigger value="calls">Call Leads</TabsTrigger>
            <TabsTrigger value="autorate">Auto-Rate</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
          </TabsList>

          <TabsContent value="message" className="space-y-6 pt-4">
            <TabIntro>
              When enabled, we auto-reply to each new Google message lead within
              ~10 minutes, then send your follow-ups until the lead responds.{" "}
              <span className="text-foreground/80 font-medium">
                These messages go to real customers on the client&apos;s behalf
              </span>{" "}
              — review the templates carefully. Saving here does <em>not</em> turn
              it on; flip the Auto-reply switch on the client&apos;s row.
            </TabIntro>
          {/* Templates */}
          <section className="space-y-3">
            <SectionEyebrow icon={MessageSquareText}>Reply templates</SectionEyebrow>
            <FieldTextarea
              label="Initial reply"
              hint="Sent within ~2 min of a new message lead. {name} is replaced with the lead's name."
              value={initialTemplate}
              onChange={setInitialTemplate}
              rows={2}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <FieldTextarea
                label="After-hours reply"
                hint="Used outside business hours."
                value={afterHoursTemplate}
                onChange={setAfterHours}
                rows={3}
              />
              <FieldTextarea
                label="No-phone reply"
                hint="Used when the lead has no phone number."
                value={noPhoneTemplate}
                onChange={setNoPhone}
                rows={3}
              />
            </div>
          </section>

          {/* Follow-ups */}
          <section className="space-y-3">
            <SectionEyebrow icon={Zap}>Follow-up sequence</SectionEyebrow>
            <p className="text-[11.5px] text-muted-foreground -mt-1">
              Sent in order if the lead doesn&apos;t reply. Delay is measured from
              the previous message. Stops the moment they respond or you mark the
              lead booked.
            </p>
            {followups.length === 0 && (
              <p className="text-[12px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-4 text-center">
                No follow-ups — only the initial reply is sent.
              </p>
            )}
            <div className="space-y-2">
              {followups.map((f, i) => (
                <div
                  key={i}
                  className="analytics-subcard rounded-xl border border-border/60 p-3"
                >
                  <div className="flex items-center gap-2 mb-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/25 text-[10.5px] font-bold tabular-nums">
                      {i + 1}
                    </span>
                    <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" />
                      after
                      <Input
                        type="number"
                        min={1}
                        className="h-7 w-20 text-center tabular-nums"
                        value={f.delayMinutes}
                        onChange={(e) =>
                          setFollowups((fs) =>
                            fs.map((x, j) =>
                              j === i
                                ? { ...x, delayMinutes: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                      />
                      minutes
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFollowups((fs) => fs.filter((_, j) => j !== i))
                      }
                      className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      aria-label="Remove follow-up"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <Textarea
                    value={f.template}
                    onChange={(e) =>
                      setFollowups((fs) =>
                        fs.map((x, j) =>
                          j === i ? { ...x, template: e.target.value } : x
                        )
                      )
                    }
                    rows={2}
                    placeholder="Follow-up message…"
                  />
                </div>
              ))}
            </div>
            {followups.length < 4 && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  setFollowups((fs) => [
                    ...fs,
                    { delayMinutes: 60, template: "" },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Add follow-up{" "}
                <span className="text-muted-foreground tabular-nums">
                  ({followups.length}/4)
                </span>
              </Button>
            )}
          </section>

          {/* Schedule */}
          <section className="space-y-3">
            <SectionEyebrow icon={Clock}>Business hours &amp; timezone</SectionEyebrow>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Opens (hour)
                  <InfoHint text="Hour the business opens (0–23). Before this, the after-hours reply is used instead of the normal one." />
                </Label>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  className="mt-1 tabular-nums"
                  value={bhStart}
                  onChange={(e) => setBhStart(Number(e.target.value))}
                />
              </div>
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Closes (hour)
                  <InfoHint text="Hour the business closes (0–23). At or after this, the after-hours reply is used." />
                </Label>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  className="mt-1 tabular-nums"
                  value={bhEnd}
                  onChange={(e) => setBhEnd(Number(e.target.value))}
                />
              </div>
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Timezone
                  <InfoHint text="IANA timezone (e.g. America/New_York) the business hours are measured in." />
                </Label>
                <Input
                  className="mt-1"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="America/New_York"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              24-hour clock. Outside {clampHour(bhStart)}:00–{clampHour(bhEnd)}:00
              the after-hours reply is used.
            </p>
          </section>

          {/* AI voice */}
          <section className="space-y-3">
            <SectionEyebrow icon={Sparkles}>AI voice</SectionEyebrow>
            <FieldTextarea
              label="Business info"
              hint="Context the AI uses to personalize replies (services, hours, service area)."
              value={businessInfo}
              onChange={setBusinessInfo}
              rows={2}
            />
            <FieldTextarea
              label="Style rules"
              hint="Tone and do/don't guidance for the drafted replies."
              value={replyInstructions}
              onChange={setReplyInstructions}
              rows={2}
            />
          </section>

          </TabsContent>

          {/* CALL LEADS — transcription (free) + AI analysis, independent toggles */}
          <TabsContent value="calls" className="space-y-5 pt-4">
            <TabIntro>
              Google records LSA phone calls. Transcription runs on your
              self-hosted Whisper (free); AI analysis (summary + rating) is a
              separate step. There&apos;s no in-app audio player yet — you get the
              transcript and summary. You can also transcribe a single call on
              demand from its lead page.
            </TabIntro>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Call transcription</p>
                <p className="text-[11px] text-muted-foreground">
                  Automatically transcribe new call recordings (free, self-hosted).
                  Independent of AI analysis.
                </p>
              </div>
              <Switch checked={callTranscription} onCheckedChange={setCallTranscription} />
            </div>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Call lead analysis (AI)</p>
                <p className="text-[11px] text-muted-foreground">
                  Once a call has a transcript, use AI to summarize it (Won / Lost /
                  Needs follow-up / Spam) and propose a rating. Uses the Auto-Rate
                  business rules + intensity.
                </p>
              </div>
              <Switch checked={rateCallAnalysis} onCheckedChange={setRateCallAnalysis} />
            </div>
          </TabsContent>

          {/* AUTO-RATE — message-lead rating + shared rules */}
          <TabsContent value="autorate" className="space-y-5 pt-4">
            <TabIntro>
              The AI reads each message lead and proposes{" "}
              <span className="text-foreground/80 font-medium">GOOD or BAD</span>.
              You approve BAD ones to dispute the lead with Google for a billing
              credit.{" "}
              <span className="text-foreground/80 font-medium">
                Nothing is sent to Google until you click Submit
              </span>{" "}
              in the Auto-Rate dialog (the star icon on the client&apos;s row).
            </TabIntro>
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Enable Auto-Rate sweep</p>
                <p className="text-[11px] text-muted-foreground">
                  Hourly, the AI proposes ratings for new leads. Review + submit
                  them from the Auto-Rate button. Nothing is sent to Google
                  automatically.
                </p>
              </div>
              <Switch checked={autoRateEnabled} onCheckedChange={setAutoRateEnabled} />
            </div>

            <div
              className={`analytics-subcard flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                autoRateAutoSubmit
                  ? "border-amber-500/40 bg-amber-500/[0.06]"
                  : "border-border/60"
              } ${!autoRateEnabled ? "opacity-50" : ""}`}
            >
              <div>
                <p className="text-[13px] font-medium">
                  Auto-submit ratings to Google (no review)
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Fully automatic. High-confidence proposals (≥85%) are submitted
                  to Google in the hourly sweep — GOOD and BAD. BAD ratings dispute
                  the lead for credit, so lower-confidence ones still wait for you.
                </p>
              </div>
              <Switch
                checked={autoRateAutoSubmit}
                disabled={!autoRateEnabled}
                onCheckedChange={setAutoRateAutoSubmit}
              />
            </div>

            <div>
              <FieldTextarea
                label="Business info for the rating AI"
                hint="What the AI needs to know to judge a lead — services, service area, and what to treat as a bad lead. Applies to message-lead ratings."
                value={rateInstructions}
                onChange={setRateInstructions}
                rows={4}
              />
              <div className="mt-1.5 rounded-lg border border-dashed border-border/60 px-3 py-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  Examples
                </p>
                <ul className="text-[11px] text-muted-foreground space-y-0.5 list-disc pl-4">
                  <li>We only serve residential customers.</li>
                  <li>Archive leads outside Austin, Round Rock, and Cedar Park.</li>
                  <li>We do not offer drain cleaning.</li>
                  <li>Treat same-day emergency repair requests as high-value leads.</li>
                </ul>
              </div>
            </div>

            <div>
              <Label className="text-[11.5px]">Rating intensity</Label>
              <input
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="mt-2 w-full accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
                <span>Always positive</span>
                <span>Balanced</span>
                <span>Always negative</span>
              </div>
              <IntensityDescription value={sensitivity} />
              <p className="text-[11px] text-muted-foreground mt-2">
                Note: if a lead&apos;s first message doesn&apos;t match your service
                type or area, the AI will rate it negatively.
              </p>
            </div>

            <ToggleRow
              label="Message lead analysis"
              checked={rateMessageAnalysis}
              onChange={setRateMessageAnalysis}
            />
            <p className="text-[11px] text-muted-foreground">
              Call-lead rating uses these same rules + intensity — turn it on under
              the <span className="font-medium">Call Leads</span> tab.
            </p>
          </TabsContent>

          {/* NOTIFICATIONS — WhatsApp wired; Discord team alerts; email/SMS soon */}
          <TabsContent value="notifications" className="space-y-5 pt-4">
            <TabIntro>
              Get pinged when leads come in. WhatsApp alerts post into this
              client&apos;s linked WhatsApp group; team alerts go to your Discord
              channel. Alerts never include customer name or phone (Google
              redacts those).
            </TabIntro>
            {/* Team alerts (Discord) */}
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-[13px] font-medium">Team alerts (Discord)</p>
                  <p className="text-[11px] text-muted-foreground">
                    Notify the team on new + replied leads.
                  </p>
                </div>
              </div>
              <Switch checked={alertsEnabled} onCheckedChange={setAlertsEnabled} />
            </div>

            {/* WhatsApp lead alerts */}
            <section className="space-y-3">
              <SectionEyebrow icon={MessageSquareText}>
                WhatsApp lead alerts
              </SectionEyebrow>
              {!account.projectId && (
                <p className="text-[11.5px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-2">
                  Link a WhatsApp group to this client&apos;s project to enable
                  alerts. Toggles save now and start firing once a group is linked.
                </p>
              )}
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <span className="flex items-center gap-1.5 text-[13px] font-medium">
                  Send WhatsApp alerts
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Send WhatsApp alerts — details"
                        className="text-muted-foreground/60 transition-colors hover:text-muted-foreground"
                      >
                        <Info className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[260px] text-left leading-relaxed">
                      Master switch. When on, the events below post into this
                      client&apos;s linked WhatsApp group. When off, no alerts are
                      sent regardless of the individual toggles.
                    </TooltipContent>
                  </Tooltip>
                </span>
                <Switch checked={waEnabled} onCheckedChange={setWaEnabled} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <ToggleRow
                  label="New lead"
                  checked={waNewLead}
                  onChange={setWaNewLead}
                  disabled={!waEnabled}
                  hint="Posts to the WhatsApp group the moment a brand-new LSA lead is pulled in from Google, with the service and a preview of the message."
                />
                <ToggleRow
                  label="Consumer replies"
                  checked={waConsumerReply}
                  onChange={setWaConsumerReply}
                  disabled={!waEnabled}
                  hint="Alerts when the customer sends a message back on a lead, with a preview of what they said — so the team can jump in."
                />
                <ToggleRow
                  label="Auto-reply sent"
                  checked={waAutoReply}
                  onChange={setWaAutoReply}
                  disabled={!waEnabled}
                  hint="Confirms in the group each time the automation sends a reply — the first auto-reply or any follow-up step — including the exact text sent."
                />
                <ToggleRow
                  label="Lead went cold"
                  checked={waSequenceComplete}
                  onChange={setWaSequenceComplete}
                  disabled={!waEnabled}
                  hint="Fires when the whole follow-up sequence finishes with no reply from the customer, e.g. 'went cold after 3 follow-ups.'"
                />
              </div>
            </section>

            {/* Weekly WhatsApp report */}
            <section className="space-y-3">
              <SectionEyebrow icon={Clock}>Weekly WhatsApp report</SectionEyebrow>
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <MessageSquareText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <p className="text-[13px] font-medium">Send a weekly summary</p>
                    <p className="text-[11px] text-muted-foreground">
                      Posts a 7-day recap (leads, calls vs messages, charged/credited,
                      outcomes) to this client&apos;s WhatsApp group every Monday.
                    </p>
                  </div>
                </div>
                <Switch checked={weeklyReportEnabled} onCheckedChange={setWeeklyReportEnabled} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11.5px] text-muted-foreground">
                  Send this week&apos;s report right now to preview it.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5"
                  disabled={sendingReport}
                  onClick={() =>
                    startSendReport(async () => {
                      const res = await sendClientLsaWeeklyReportNow(account.lsaCustomerId);
                      if ("error" in res) {
                        toast.error(res.error);
                        return;
                      }
                      if (res.sent) toast.success("Weekly report sent to WhatsApp");
                      else toast.message(res.reason ?? "Nothing to send", { description: res.preview });
                    })
                  }
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sendingReport ? "animate-spin" : ""}`} />
                  Send now
                </Button>
              </div>
            </section>

            {/* Google dashboard sync (pilot) */}
            <section className="space-y-3">
              <SectionEyebrow icon={Zap}>Google dashboard sync (pilot)</SectionEyebrow>
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <div>
                  <p className="text-[13px] font-medium">Push Booked / Archive to Google</p>
                  <p className="text-[11px] text-muted-foreground">
                    Marks leads Booked/Archived in the LSA dashboard. Requires the
                    automation account to be granted access to this client&apos;s LSA
                    account.
                  </p>
                </div>
                <Switch checked={portalSyncEnabled} onCheckedChange={setPortalSyncEnabled} />
              </div>
            </section>

            <div className="rounded-xl border border-dashed border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
              Email / SMS alerts — <span className="font-medium">coming soon</span>.
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter className="pt-5">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={pending}
            className="bg-emerald-600 hover:bg-emerald-500 text-white"
          >
            {pending ? "Saving…" : "Save configuration"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FieldTextarea({
  label,
  hint,
  value,
  onChange,
  rows = 2,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <div>
      <Label className="text-[11.5px]">{label}</Label>
      <Textarea
        className="mt-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
      />
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function clampHour(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(23, Math.max(0, Math.round(n)));
}

/* ---- Auto-Rate review dialog --------------------------------------- */

function AutoRateDialog({
  account,
  onClose,
}: {
  account: LsaAccountView;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<AutoRateProposal[]>([]);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      setRows(await listClientLsaProposals(account.lsaCustomerId));
    });
  }, [account.lsaCustomerId]);

  function analyze() {
    startTransition(async () => {
      const res = await analyzeClientLsaLeads(account.lsaCustomerId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(`Analyzed — ${res.proposed} new proposal(s)`);
      setRows(await listClientLsaProposals(account.lsaCustomerId));
    });
  }
  function submit(leadId: string) {
    startTransition(async () => {
      const res = await submitClientLsaRating(account.lsaCustomerId, leadId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(res.alreadySubmitted ? "Already submitted to Google" : "Submitted to Google");
      setRows((rs) => rs.filter((r) => r.leadId !== leadId));
    });
  }
  function dismiss(leadId: string) {
    startTransition(async () => {
      const res = await dismissClientLsaProposal(account.lsaCustomerId, leadId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      setRows((rs) => rs.filter((r) => r.leadId !== leadId));
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-[min(760px,95vw)] max-h-[88vh] overflow-y-auto gap-0">
        <DialogHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-[16px] tracking-tight truncate">
              Auto-Rate — {account.businessName}
            </DialogTitle>
            <Button
              size="sm"
              variant="outline"
              onClick={analyze}
              disabled={pending}
              className="gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {pending ? "Working…" : "Analyze leads"}
            </Button>
          </div>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-8 text-center">
            No proposals yet. Click &ldquo;Analyze leads&rdquo; to have the AI
            review this client&apos;s message leads.
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => (
              <div
                key={r.leadId}
                className="analytics-subcard rounded-xl border border-border/60 p-3"
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
                      r.proposal === "BAD"
                        ? "bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-rose-500/25"
                        : "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"
                    }`}
                  >
                    {r.proposal}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {r.reasonCategory} · {r.confidence}% · {r.service ?? "LSA lead"}
                  </span>
                </div>
                {r.preview && (
                  <p className="text-[12px] text-muted-foreground line-clamp-2 mb-1">
                    &ldquo;{r.preview}&rdquo;
                  </p>
                )}
                <p className="text-[12.5px] mb-2">{r.rationale}</p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => submit(r.leadId)}
                    disabled={pending}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    Submit to Google
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => dismiss(r.leadId)}
                    disabled={pending}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
