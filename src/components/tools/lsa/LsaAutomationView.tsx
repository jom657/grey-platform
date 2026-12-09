"use client";

import {
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ComponentType,
} from "react";
import { toast } from "sonner";
import {
  Radio,
  Settings2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Star,
  Search,
  ChevronRight,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  type AutoRateProposal,
} from "@/actions/lsa-automation";
import Link from "next/link";
import { LsaPanel, LeadAvatar } from "@/components/lsa/lsa-ui";
import { LsaInboxView } from "@/components/lsa/LsaInboxView";
import { InfoHint, LsaConfigDialog, TabIntro } from "@/components/tool-pages/lsa/LsaConfigDialog";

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
        <LsaConfigDialog
          account={editing}
          host="team"
          actions={{
            load: () => getLsaConfig(editing.lsaCustomerId),
            save: (patch) => upsertLsaConfig({ ...patch, lsaCustomerId: editing.lsaCustomerId }),
            sendWeeklyReport: () => sendClientLsaWeeklyReportNow(editing.lsaCustomerId),
          }}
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
