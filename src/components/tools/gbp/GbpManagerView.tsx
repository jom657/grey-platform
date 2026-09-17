"use client";

import { useEffect, useMemo, useState, useTransition, type ComponentType } from "react";
import { toast } from "sonner";
import {
  Star, Search, Sparkles, Send, Trash2, Pencil, MessageSquare, MapPin,
  RefreshCw, Link2, Unlink, Settings2, Wand2, Inbox, ChevronLeft, Info,
  BarChart3, TrendingUp, TrendingDown, Minus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LsaPanel, StatTile, LeadAvatar } from "@/components/lsa/lsa-ui";
import {
  listGbpRecords, syncGbpClientAction, syncAllGbpClients,
  listGbpClientRows, toggleGbpAutomation,
  draftGbpReplyForRecord, postGbpReplyForRecord, deleteGbpReplyForRecord,
  listGbpLinksAction, listUnlinkedGbpLocations, linkGbpLocationAction,
  unlinkGbpLocationAction, suggestGbpMatches, getGbpConfig, updateGbpConfig,
  type GbpClientRow,
} from "@/actions/gbp";
import { buildGbpReport } from "@/lib/gbp/report";
import type { GbpConfigInput, GbpWhatsappNotify } from "@/lib/gbp/config";
import type { GbpLocation } from "@/lib/gbp/types";
import type { GbpAutomationConfig, GbpLocationLink, GbpReviewRecord } from "@prisma/client";

type Tab = "reviews" | "locations" | "settings" | "report";
const DEFAULT_WA: GbpWhatsappNotify = { enabled: false, onNewReview: false, onNegativeReview: true, onAutoPosted: false };

/* ---------- small helpers ---------- */
function ratingTone(n: number) {
  if (n >= 4) return { star: "fill-emerald-400 text-emerald-400" };
  if (n === 3) return { star: "fill-amber-400 text-amber-400" };
  return { star: "fill-rose-400 text-rose-400" };
}
function StarRow({ n }: { n: number }) {
  const tone = ratingTone(n);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} star${n === 1 ? "" : "s"}`}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-3.5 w-3.5 ${i <= n ? tone.star : "text-muted-foreground/25"}`} />)}
    </span>
  );
}
function fmtDate(d: Date | string | null): string {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function InfoHint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" tabIndex={-1} aria-label="More info" className="inline-flex text-muted-foreground/50 hover:text-muted-foreground transition-colors">
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-[11.5px] leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}
function IconAction({ icon: Icon, label, tip, onClick, badge }: {
  icon: ComponentType<{ className?: string }>; label: string; tip: string; onClick: () => void; badge?: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} onClick={onClick}
          className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/50 hover:border-border transition-colors">
          <Icon className="h-4 w-4" />
          {badge != null && badge > 0 && (
            <span className="absolute -top-1.5 -right-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white tabular-nums">{badge}</span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent className="text-[11.5px]">{tip}</TooltipContent>
    </Tooltip>
  );
}
function StatusChip({ enabled, locationCount }: { enabled: boolean; locationCount: number }) {
  const meta = enabled
    ? { label: "Active", chip: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25", dot: "bg-emerald-500" }
    : locationCount > 0
      ? { label: "Ready", chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-blue-500/25", dot: "bg-blue-500" }
      : { label: "Setup needed", chip: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25", dot: "bg-amber-500" };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset ${meta.chip}`}>
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

/* =========================================================================
   Landing — overview table (mirrors the LSA Auto-Reply page)
   ========================================================================= */
export function GbpAutomationView({ rows: initialRows }: { rows: GbpClientRow[] }) {
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<GbpClientRow | null>(null);
  const [detailTab, setDetailTab] = useState<Tab>("reviews");
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.businessName.toLowerCase().includes(q) || (r.projectName?.toLowerCase().includes(q) ?? false));
  }, [rows, query]);

  const stats = useMemo(() => ({
    total: rows.length,
    active: rows.filter((r) => r.enabled).length,
    configured: rows.filter((r) => r.locationCount > 0).length,
  }), [rows]);

  function refreshRows() {
    startTransition(async () => setRows(await listGbpClientRows()));
  }
  function onToggle(row: GbpClientRow, next: boolean) {
    startTransition(async () => {
      const res = await toggleGbpAutomation(row.clientAccountId, next);
      if ("error" in res) return void toast.error((res as { error: string }).error);
      setRows((rs) => rs.map((r) => (r.clientAccountId === row.clientAccountId ? { ...r, enabled: next } : r)));
      toast.success(next ? "Automation enabled" : "Automation disabled");
    });
  }
  function onSyncAll() {
    startTransition(async () => {
      const res = await syncAllGbpClients();
      toast.success(`Synced ${res.clients} client${res.clients === 1 ? "" : "s"} · ${res.synced} reviews${res.created ? ` · ${res.created} new` : ""}`);
    });
  }
  function open(row: GbpClientRow, tab: Tab) { setSelected(row); setDetailTab(tab); }

  if (selected) {
    return (
      <GbpClientDetail
        client={{ id: selected.clientAccountId, businessName: selected.businessName }}
        initialTab={detailTab}
        onBack={() => { setSelected(null); refreshRows(); }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-3 sm:max-w-md">
        <StatTile label="Clients" value={stats.total} />
        <StatTile label="Active" value={stats.active} accent="text-emerald-600 dark:text-emerald-300" />
        <StatTile label="Configured" value={stats.configured} />
      </div>

      <LsaPanel>
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
              <Star className="h-[17px] w-[17px]" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold tracking-tight">Business Profile clients</h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">Enable review monitoring per client and manage AI replies.</p>
            </div>
          </div>
          <Button size="sm" variant="outline" className="gap-1.5 h-8" disabled={pending} onClick={onSyncAll} title="Pull the latest reviews for every client with linked locations">
            <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
            Sync all
          </Button>
        </div>

        {rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60"><Star className="h-5 w-5 text-muted-foreground" /></div>
            <div>
              <p className="text-sm font-semibold">No clients yet</p>
              <p className="text-[12px] text-muted-foreground mt-1 max-w-sm">Create clients in the hub, then link their Google Business Profile locations here.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="px-5 pb-3">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search client or project…" className="h-9 pl-9" />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse">
                <thead>
                  <tr className="border-b border-border/50 [&>th]:h-10 [&>th]:px-5 [&>th]:text-left [&>th]:text-[11px] [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.08em] [&>th]:text-muted-foreground">
                    <th>Client</th>
                    <th>Project</th>
                    <th><span className="inline-flex items-center gap-1">Status <InfoHint text="Setup needed = no locations linked. Ready = locations linked, monitoring off. Active = automation on." /></span></th>
                    <th className="!text-center"><span className="inline-flex items-center gap-1">Automation <InfoHint text="Master switch. Link at least one location first, then turn it on." /></span></th>
                    <th className="!text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr><td colSpan={5} className="px-5 py-12 text-center text-[12.5px] text-muted-foreground">No clients match &ldquo;{query}&rdquo;.</td></tr>
                  ) : (
                    filtered.map((row) => (
                      <tr key={row.clientAccountId} className="group h-[64px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/25">
                        <td className="px-5">
                          <button onClick={() => open(row, "reviews")} className="flex items-center gap-3 min-w-0 group/name text-left">
                            <LeadAvatar id={row.clientAccountId} name={row.businessName} />
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-semibold truncate leading-tight group-hover/name:text-emerald-600 dark:group-hover/name:text-emerald-400 transition-colors">{row.businessName}</div>
                              <div className="text-[11px] text-muted-foreground leading-tight mt-0.5 tabular-nums">
                                {row.locationCount} location{row.locationCount === 1 ? "" : "s"}
                                {row.enabled && row.replyMode !== "MANUAL" && <span className="ml-1.5 text-emerald-600/80 dark:text-emerald-400/80">· {row.replyMode === "AUTO_POST" ? "auto-post" : "auto-draft"}</span>}
                              </div>
                            </div>
                          </button>
                        </td>
                        <td className="px-5 text-[12.5px] text-muted-foreground truncate max-w-[220px]">{row.projectName ?? "—"}</td>
                        <td className="px-5"><StatusChip enabled={row.enabled} locationCount={row.locationCount} /></td>
                        <td className="px-5">
                          <div className="flex items-center justify-center">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex">
                                  <Switch checked={row.enabled} disabled={pending || row.locationCount === 0} onCheckedChange={(v) => onToggle(row, v)} aria-label="Toggle automation" />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[240px] text-[11.5px] leading-relaxed">
                                {row.locationCount === 0 ? "Link a location first, then you can turn automation on." : "Turn review monitoring + replies on or off for this client."}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                        <td className="px-5">
                          <div className="flex justify-end gap-1.5">
                            <IconAction icon={MessageSquare} label="Reviews" tip="View reviews & reply queue" onClick={() => open(row, "reviews")} />
                            <IconAction icon={MapPin} label="Locations" tip="Link / unlink Google locations" onClick={() => open(row, "locations")} />
                            <IconAction icon={Settings2} label="Settings" tip="Reply mode, voice, alerts" onClick={() => open(row, "settings")} />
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
    </div>
  );
}

/* =========================================================================
   Detail — one client (reviews / locations / settings)
   ========================================================================= */
function GbpClientDetail({ client, initialTab, onBack }: {
  client: { id: string; businessName: string }; initialTab: Tab; onBack: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [records, setRecords] = useState<GbpReviewRecord[]>([]);
  const [links, setLinks] = useState<GbpLocationLink[]>([]);
  const [config, setConfig] = useState<GbpAutomationConfig | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();

  useEffect(() => {
    startLoading(async () => {
      const [recs, allLinks, cfg] = await Promise.all([listGbpRecords(client.id), listGbpLinksAction(), getGbpConfig(client.id)]);
      setRecords(recs); setLinks(allLinks.filter((l) => l.clientAccountId === client.id)); setConfig(cfg); setLoaded(true);
    });
  }, [client.id]);

  const stats = useMemo(() => {
    const total = records.length;
    const needs = records.filter((r) => r.replyState === "NONE").length;
    const replied = records.filter((r) => r.replyState === "POSTED").length;
    const rated = records.filter((r) => r.starRating > 0);
    const avg = rated.length ? rated.reduce((s, r) => s + r.starRating, 0) / rated.length : 0;
    return { total, needs, avg, responseRate: total ? Math.round((replied / total) * 100) : 0 };
  }, [records]);

  function sync() {
    startBusy(async () => {
      const res = await syncGbpClientAction(client.id);
      toast.success(`Synced ${res.synced} review${res.synced === 1 ? "" : "s"}${res.created ? `, ${res.created} new` : ""}`);
      setRecords(await listGbpRecords(client.id));
    });
  }

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted-foreground hover:text-foreground transition-colors">
        <ChevronLeft className="h-4 w-4" />Back to all clients
      </button>

      <LsaPanel bodyClassName="p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <LeadAvatar id={client.id} name={client.businessName} size={44} />
            <div className="min-w-0">
              <h2 className="text-[16px] font-bold tracking-tight truncate">{client.businessName}</h2>
              <p className="text-[11.5px] text-muted-foreground mt-0.5">
                {links.length} location{links.length === 1 ? "" : "s"} linked{config?.enabled ? " · automation on" : " · automation off"}
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" className="h-8 gap-1.5 shrink-0" disabled={busy || loading} onClick={sync}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />Sync reviews
          </Button>
        </div>
        {loaded && (
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <StatTile label="Reviews" value={stats.total} />
            <StatTile label="Avg rating" value={stats.avg ? stats.avg.toFixed(1) : "—"} accent={stats.avg >= 4 ? "text-emerald-600 dark:text-emerald-300" : stats.avg >= 3 ? "text-amber-600 dark:text-amber-300" : stats.avg ? "text-rose-600 dark:text-rose-300" : "text-foreground"} />
            <StatTile label="Needs reply" value={stats.needs} accent={stats.needs ? "text-amber-600 dark:text-amber-300" : "text-foreground"} />
            <StatTile label="Response rate" value={`${stats.responseRate}%`} accent={stats.responseRate >= 80 ? "text-emerald-600 dark:text-emerald-300" : "text-foreground"} />
          </div>
        )}
      </LsaPanel>

      <div className="flex items-center gap-1 border-b border-border/50">
        {([["reviews", "Reviews", MessageSquare], ["report", "Report", BarChart3], ["locations", "Locations", MapPin], ["settings", "Settings", Settings2]] as const).map(([id, label, Icon]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[12.5px] font-medium transition-colors ${tab === id ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            <Icon className="h-3.5 w-3.5" />{label}
            {tab === id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.6)]" />}
          </button>
        ))}
      </div>

      {tab === "reviews" && <ReviewsTab records={records} loading={loading} busy={busy} setRecords={setRecords} onSync={sync} />}
      {tab === "report" && <ReportTab records={records} loading={loading} />}
      {tab === "locations" && <LocationsTab clientId={client.id} links={links} setLinks={setLinks} />}
      {tab === "settings" && config && <SettingsTab clientId={client.id} config={config} setConfig={setConfig} />}
    </div>
  );
}

/* ---------- shared ---------- */
function EmptyPanel({ icon: Icon, title, sub, action }: { icon: ComponentType<{ className?: string }>; title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20"><Icon className="h-5 w-5 text-emerald-500 dark:text-emerald-400" /></span>
      <p className="mt-3 text-[14px] font-semibold">{title}</p>
      <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">{sub}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
function Pill({ tone, children }: { tone: "emerald" | "amber" | "sky"; children: React.ReactNode }) {
  const map = {
    emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
    amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
    sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-sky-500/25",
  }[tone];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${map}`}>{children}</span>;
}

/* ---------- Reviews tab ---------- */
function ReviewsTab({ records, loading, busy, setRecords, onSync }: {
  records: GbpReviewRecord[]; loading: boolean; busy: boolean;
  setRecords: React.Dispatch<React.SetStateAction<GbpReviewRecord[]>>; onSync: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "needs" | "drafted">("all");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [openEditor, setOpenEditor] = useState<Record<string, boolean>>({});
  const [work, startWork] = useTransition();

  const counts = useMemo(() => ({
    all: records.length,
    needs: records.filter((r) => r.replyState === "NONE").length,
    drafted: records.filter((r) => r.replyState === "DRAFTED").length,
  }), [records]);
  const shown = useMemo(() => {
    if (filter === "needs") return records.filter((r) => r.replyState === "NONE");
    if (filter === "drafted") return records.filter((r) => r.replyState === "DRAFTED");
    return records;
  }, [records, filter]);

  function patch(reviewId: string, data: Partial<GbpReviewRecord>) {
    setRecords((rs) => rs.map((r) => (r.reviewId === reviewId ? { ...r, ...data } : r)));
  }
  function draft(r: GbpReviewRecord) {
    startWork(async () => {
      const res = await draftGbpReplyForRecord(r.reviewId);
      if ("error" in res) return void toast.error(res.error);
      setDrafts((d) => ({ ...d, [r.reviewId]: res.text })); setOpenEditor((e) => ({ ...e, [r.reviewId]: true }));
      patch(r.reviewId, { replyState: "DRAFTED", draftText: res.text });
    });
  }
  function post(r: GbpReviewRecord) {
    const text = drafts[r.reviewId] ?? r.draftText ?? "";
    startWork(async () => {
      const res = await postGbpReplyForRecord(r.reviewId, text);
      if ("error" in res) return void toast.error(res.error);
      toast.success("Reply posted to Google"); setOpenEditor((e) => ({ ...e, [r.reviewId]: false }));
      patch(r.reviewId, { replyState: "POSTED", ownerReplyComment: text });
    });
  }
  function removeReply(r: GbpReviewRecord) {
    startWork(async () => {
      const res = await deleteGbpReplyForRecord(r.reviewId);
      if ("error" in res) return void toast.error(res.error);
      toast.success("Reply deleted"); patch(r.reviewId, { replyState: "NONE", ownerReplyComment: null, draftText: null });
    });
  }
  const disabled = busy || work;
  const FILTERS: [typeof filter, string, number][] = [["all", "All", counts.all], ["needs", "Needs reply", counts.needs], ["drafted", "Drafted", counts.drafted]];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        {FILTERS.map(([f, label, count]) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
            {label}<span className={`tabular-nums text-[10.5px] ${filter === f ? "opacity-80" : "opacity-50"}`}>{count}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl border border-border/40 bg-card/30 animate-pulse" />)}</div>
      ) : shown.length === 0 ? (
        <EmptyPanel icon={Inbox} title="No reviews yet"
          sub={records.length === 0 ? "Sync to pull this client's latest Google reviews." : "Nothing matches this filter."}
          action={records.length === 0 ? <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={onSync}><RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />Sync reviews</Button> : undefined} />
      ) : (
        <div className="space-y-3">
          {shown.map((r) => {
            const editing = openEditor[r.reviewId];
            return (
              <div key={r.reviewId} className="group rounded-2xl border border-border/60 bg-card/40 p-4 transition-colors hover:border-border">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <LeadAvatar id={r.reviewer} name={r.reviewer} size={38} />
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold truncate">{r.reviewer}</p>
                      <div className="mt-1 flex items-center gap-2"><StarRow n={r.starRating} /><span className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(r.reviewCreateTime)}</span></div>
                    </div>
                  </div>
                  {r.replyState === "POSTED" ? <Pill tone="emerald">Replied</Pill> : r.replyState === "DRAFTED" ? <Pill tone="sky">Drafted</Pill> : <Pill tone="amber">Needs reply</Pill>}
                </div>

                {r.comment && (
                  <div className="mt-3 rounded-xl bg-background/40 ring-1 ring-inset ring-border/40 px-3.5 py-2.5">
                    <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-foreground/90">{r.comment}</p>
                  </div>
                )}

                {r.replyState === "POSTED" && r.ownerReplyComment && !editing && (
                  <div className="mt-3 rounded-xl bg-emerald-500/[0.06] px-3.5 py-2.5 ring-1 ring-inset ring-emerald-500/15">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-600/80 dark:text-emerald-400/80">Your reply</p>
                    <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words">{r.ownerReplyComment}</p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={disabled} onClick={() => { setDrafts((d) => ({ ...d, [r.reviewId]: r.ownerReplyComment ?? "" })); setOpenEditor((e) => ({ ...e, [r.reviewId]: true })); }}><Pencil className="h-3.5 w-3.5" />Edit</Button>
                      <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-destructive" disabled={disabled} onClick={() => removeReply(r)}><Trash2 className="h-3.5 w-3.5" />Delete</Button>
                    </div>
                  </div>
                )}

                {editing ? (
                  <div className="mt-3 space-y-2">
                    <Textarea value={drafts[r.reviewId] ?? r.draftText ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [r.reviewId]: e.target.value }))} rows={3} className="text-[13px]" placeholder="Write a reply…" />
                    <div className="flex gap-2">
                      <Button size="sm" className="h-8 gap-1.5" disabled={disabled} onClick={() => post(r)}><Send className="h-3.5 w-3.5" />Post reply</Button>
                      <Button size="sm" variant="ghost" className="h-8" disabled={disabled} onClick={() => setOpenEditor((e) => ({ ...e, [r.reviewId]: false }))}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  r.replyState !== "POSTED" && (
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={disabled} onClick={() => draft(r)}><Sparkles className="h-3.5 w-3.5" />{r.replyState === "DRAFTED" ? "Re-draft (AI)" : "Draft reply (AI)"}</Button>
                      {r.replyState === "DRAFTED" && (
                        <Button size="sm" className="h-8 gap-1.5" disabled={disabled} onClick={() => { setDrafts((d) => ({ ...d, [r.reviewId]: r.draftText ?? "" })); setOpenEditor((e) => ({ ...e, [r.reviewId]: true })); }}><Send className="h-3.5 w-3.5" />Review &amp; post</Button>
                      )}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------- Report tab ---------- */
function Delta({ cur, prior, unit = "" }: { cur: number; prior: number; unit?: string }) {
  const diff = Math.round((cur - prior) * 10) / 10;
  if (cur === 0 && prior === 0) return <span className="text-[11px] text-muted-foreground/60">—</span>;
  const up = diff > 0, flat = diff === 0;
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown;
  const tone = flat ? "text-muted-foreground" : up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400";
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${tone}`}>
      <Icon className="h-3 w-3" />{diff > 0 ? "+" : ""}{diff}{unit}
    </span>
  );
}
function ReportStat({ label, value, delta }: { label: string; value: React.ReactNode; delta?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/40 px-4 py-3">
      <p className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <p className="text-[24px] font-bold tabular-nums tracking-tight leading-none">{value}</p>
        {delta}
      </div>
    </div>
  );
}
function ReportTab({ records, loading }: { records: GbpReviewRecord[]; loading: boolean }) {
  const [windowDays, setWindowDays] = useState(30);
  const report = useMemo(() => buildGbpReport(records, windowDays), [records, windowDays]);
  const distMax = Math.max(1, ...([5, 4, 3, 2, 1] as const).map((s) => report.starDistribution[s]));
  const volMax = Math.max(1, ...report.volumeSeries.map((b) => b.count));
  const barTone = (s: number) => (s >= 4 ? "bg-emerald-500" : s === 3 ? "bg-amber-500" : "bg-rose-500");

  if (loading) return <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-xl border border-border/40 bg-card/30 animate-pulse" />)}</div>;
  if (records.length === 0) return <EmptyPanel icon={BarChart3} title="No data yet" sub="Sync this client's reviews to see their reputation report." />;

  const WINDOWS: [number, string][] = [[30, "30 days"], [90, "90 days"], [3650, "All time"]];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1.5">
        {WINDOWS.map(([d, label]) => (
          <button key={d} onClick={() => setWindowDays(d)}
            className={`rounded-full px-3 py-1 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${windowDays === d ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{label}</button>
        ))}
        {windowDays !== 3650 && <span className="ml-1 text-[11px] text-muted-foreground">vs. prior {windowDays} days</span>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <ReportStat label="Avg rating" value={report.avgRating ? report.avgRating.toFixed(1) : "—"} delta={windowDays !== 3650 && <Delta cur={report.avgRating} prior={report.avgRatingPrior} />} />
        <ReportStat label="Reviews" value={report.volume} delta={windowDays !== 3650 && <Delta cur={report.volume} prior={report.volumePrior} />} />
        <ReportStat label="Response rate" value={`${report.responseRate}%`} delta={windowDays !== 3650 && <Delta cur={report.responseRate} prior={report.responseRatePrior} unit="pts" />} />
        <ReportStat label="Median reply time" value={report.medianTurnaroundHours == null ? "—" : report.medianTurnaroundHours < 48 ? `${report.medianTurnaroundHours}h` : `${Math.round(report.medianTurnaroundHours / 24)}d`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Star distribution */}
        <section className="rounded-2xl border border-border/60 bg-card/40 p-4">
          <h3 className="text-[13px] font-semibold mb-3 inline-flex items-center gap-2"><Star className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />Rating distribution</h3>
          <div className="space-y-2">
            {([5, 4, 3, 2, 1] as const).map((s) => {
              const count = report.starDistribution[s];
              return (
                <div key={s} className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-0.5 w-8 text-[11.5px] font-medium tabular-nums text-muted-foreground">{s}<Star className="h-3 w-3 fill-current" /></span>
                  <div className="flex-1 h-2.5 rounded-full bg-muted/50 overflow-hidden">
                    <div className={`h-full rounded-full ${barTone(s)} transition-all`} style={{ width: `${(count / distMax) * 100}%` }} />
                  </div>
                  <span className="w-8 text-right text-[11.5px] tabular-nums text-muted-foreground">{count}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Volume over time */}
        <section className="rounded-2xl border border-border/60 bg-card/40 p-4">
          <h3 className="text-[13px] font-semibold mb-3 inline-flex items-center gap-2"><BarChart3 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />Review volume</h3>
          <div className="flex items-end gap-1.5 h-28">
            {report.volumeSeries.map((b, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                <div className="w-full flex items-end justify-center h-full">
                  <div className="w-full max-w-[28px] rounded-t bg-gradient-to-t from-emerald-500/40 to-emerald-400 transition-all" style={{ height: `${Math.max(b.count ? 8 : 2, (b.count / volMax) * 100)}%` }} title={`${b.count} review${b.count === 1 ? "" : "s"}`} />
                </div>
                <span className="text-[9px] text-muted-foreground truncate w-full text-center">{b.label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ---------- Locations tab ---------- */
function LocationsTab({ clientId, links, setLinks }: {
  clientId: string; links: GbpLocationLink[]; setLinks: React.Dispatch<React.SetStateAction<GbpLocationLink[]>>;
}) {
  const [unlinked, setUnlinked] = useState<GbpLocation[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, startBusy] = useTransition();

  function loadUnlinked() { startBusy(async () => setUnlinked(await listUnlinkedGbpLocations())); }
  function link(loc: GbpLocation) {
    startBusy(async () => {
      const l = await linkGbpLocationAction(loc.name, clientId, loc.title, loc.address);
      setLinks((ls) => [...ls, l]); setUnlinked((u) => (u ? u.filter((x) => x.name !== loc.name) : u)); toast.success(`Linked ${loc.title}`);
    });
  }
  function unlink(l: GbpLocationLink) {
    startBusy(async () => { await unlinkGbpLocationAction(l.locationName); setLinks((ls) => ls.filter((x) => x.locationName !== l.locationName)); toast.success("Unlinked"); });
  }
  function autoMatch() {
    startBusy(async () => {
      const suggestions = await suggestGbpMatches();
      const mine = suggestions.filter((s) => s.clientAccountId === clientId);
      if (mine.length === 0) return void toast.info("No confident auto-matches for this client.");
      const all = unlinked ?? (await listUnlinkedGbpLocations());
      let n = 0;
      for (const s of mine) {
        const loc = all.find((l) => l.name === s.locationName); if (!loc) continue;
        const l = await linkGbpLocationAction(loc.name, clientId, loc.title, loc.address);
        setLinks((ls) => (ls.some((x) => x.locationName === l.locationName) ? ls : [...ls, l])); n++;
      }
      setUnlinked(null); toast.success(`Auto-linked ${n} location${n === 1 ? "" : "s"}`);
    });
  }
  const shownUnlinked = useMemo(() => {
    if (!unlinked) return [];
    const q = query.trim().toLowerCase();
    return q ? unlinked.filter((l) => l.title.toLowerCase().includes(q) || (l.address ?? "").toLowerCase().includes(q)) : unlinked;
  }, [unlinked, query]);

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold inline-flex items-center gap-2"><MapPin className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />Linked locations <span className="text-muted-foreground tabular-nums">({links.length})</span></h3>
          <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={busy} onClick={autoMatch}><Wand2 className="h-3.5 w-3.5" />Auto-match</Button>
        </div>
        <div className="mt-2 rounded-2xl border border-border/60 bg-card/40 divide-y divide-border/30 overflow-hidden">
          {links.length === 0 ? (
            <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">No locations linked yet. Use “Auto-match” or add one below.</p>
          ) : (
            links.map((l) => (
              <div key={l.locationName} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors">
                <LeadAvatar id={l.locationName} name={l.title ?? "?"} size={30} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium truncate">{l.title ?? l.locationName}</p>
                  {l.address && <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1 truncate"><MapPin className="h-3 w-3 shrink-0" />{l.address}</p>}
                </div>
                <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-destructive shrink-0" disabled={busy} onClick={() => unlink(l)}><Unlink className="h-3.5 w-3.5" />Unlink</Button>
              </div>
            ))
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold inline-flex items-center gap-2"><Link2 className="h-3.5 w-3.5 text-muted-foreground" />Add a location</h3>
          <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={busy} onClick={loadUnlinked}><Link2 className="h-3.5 w-3.5" />{unlinked ? "Reload" : "Load unlinked"}</Button>
        </div>
        {unlinked && (
          <div className="mt-2 space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search unlinked locations…" className="pl-8 h-9 text-[13px]" />
            </div>
            <div className="rounded-2xl border border-border/60 bg-card/40 divide-y divide-border/30 max-h-[50vh] overflow-y-auto overflow-hidden">
              {shownUnlinked.length === 0 ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No unlinked locations match.</p>
              ) : (
                shownUnlinked.map((loc) => (
                  <div key={loc.name} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors">
                    <LeadAvatar id={loc.name} name={loc.title} size={30} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium truncate">{loc.title}</p>
                      {loc.address && <p className="text-[11px] text-muted-foreground truncate">{loc.address}</p>}
                    </div>
                    <Button size="sm" variant="outline" className="h-7 gap-1.5 shrink-0" disabled={busy} onClick={() => link(loc)}><Link2 className="h-3.5 w-3.5" />Link</Button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Settings tab ---------- */
function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start gap-3 py-1.5 cursor-pointer">
      <span className="mt-0.5"><Switch checked={checked} onCheckedChange={onChange} /></span>
      <span className="min-w-0">
        <span className="text-[13px] font-medium">{label}</span>
        {hint && <span className="block text-[11.5px] text-muted-foreground leading-relaxed">{hint}</span>}
      </span>
    </label>
  );
}
function SettingsSection({ title, icon: Icon, children }: { title: string; icon: ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border/60 bg-card/40 p-4">
      <h3 className="text-[13px] font-semibold mb-2 inline-flex items-center gap-2"><Icon className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />{title}</h3>
      {children}
    </section>
  );
}
function SettingsTab({ clientId, config, setConfig }: {
  clientId: string; config: GbpAutomationConfig; setConfig: React.Dispatch<React.SetStateAction<GbpAutomationConfig | null>>;
}) {
  const wa = (config.notifyWhatsapp as GbpWhatsappNotify | null) ?? DEFAULT_WA;
  const [form, setForm] = useState<GbpConfigInput>({
    enabled: config.enabled, monitorEnabled: config.monitorEnabled, replyMode: config.replyMode,
    autoPostMinStars: config.autoPostMinStars, signature: config.signature, replyInstructions: config.replyInstructions,
    alertsEnabled: config.alertsEnabled, notifyDiscord: config.notifyDiscord, notifyInApp: config.notifyInApp,
    notifyEmail: config.notifyEmail, notifyWhatsapp: wa, negativeThreshold: config.negativeThreshold, timezone: config.timezone,
  });
  const [saving, startSaving] = useTransition();
  function set<K extends keyof GbpConfigInput>(k: K, v: GbpConfigInput[K]) { setForm((f) => ({ ...f, [k]: v })); }
  function setWa<K extends keyof GbpWhatsappNotify>(k: K, v: GbpWhatsappNotify[K]) { setForm((f) => ({ ...f, notifyWhatsapp: { ...(f.notifyWhatsapp ?? DEFAULT_WA), [k]: v } })); }
  function save() { startSaving(async () => { const updated = await updateGbpConfig(clientId, form); setConfig(updated); toast.success("Settings saved"); }); }
  const waCfg = form.notifyWhatsapp ?? DEFAULT_WA;

  return (
    <div className="space-y-4 max-w-2xl">
      <SettingsSection title="Automation" icon={Settings2}>
        <Toggle label="Enabled" checked={form.enabled} onChange={(v) => set("enabled", v)} hint="Master switch. When off, nothing runs for this client." />
        <Toggle label="Background monitoring" checked={form.monitorEnabled} onChange={(v) => set("monitorEnabled", v)} hint="Poll for new reviews every 15 minutes and alert on new ones." />
        <div className="pt-3">
          <p className="text-[12.5px] font-medium mb-1.5">Reply mode</p>
          <div className="flex gap-1.5 flex-wrap">
            {([["MANUAL", "Manual"], ["AUTO_DRAFT", "Auto-draft"], ["AUTO_POST", "Auto-post"]] as const).map(([m, label]) => (
              <button key={m} onClick={() => set("replyMode", m)}
                className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${form.replyMode === m ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{label}</button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="text-[12.5px] text-muted-foreground">Auto-post only reviews ≥</span>
            <Input type="number" min={1} max={5} value={form.autoPostMinStars} onChange={(e) => set("autoPostMinStars", Math.max(1, Math.min(5, Number(e.target.value) || 4)))} className="h-8 w-16 text-[13px]" />
            <span className="text-[12.5px] text-muted-foreground">★</span>
          </div>
          <p className="mt-2 text-[11.5px] text-amber-600/90 dark:text-amber-400/80 bg-amber-500/[0.07] rounded-lg px-3 py-2 ring-1 ring-inset ring-amber-500/15">Reviews at or below the negative threshold are always held for a manual reply — never auto-posted.</p>
        </div>
      </SettingsSection>

      <SettingsSection title="Reply voice" icon={Sparkles}>
        <div className="space-y-2.5">
          <div><label className="text-[12.5px] text-muted-foreground">Signature</label><Input value={form.signature ?? ""} onChange={(e) => set("signature", e.target.value || null)} placeholder="— The Founders Team" className="mt-1 h-9 text-[13px]" /></div>
          <div><label className="text-[12.5px] text-muted-foreground">Style / do &amp; don&apos;t rules</label><Textarea value={form.replyInstructions ?? ""} onChange={(e) => set("replyInstructions", e.target.value || null)} rows={3} placeholder="Never mention pricing. Keep it friendly and local." className="mt-1 text-[13px]" /></div>
          <p className="text-[11.5px] text-muted-foreground">The client&apos;s Client Brain is also used automatically for brand context.</p>
        </div>
      </SettingsSection>

      <SettingsSection title="Alerts" icon={MessageSquare}>
        <Toggle label="Alerts enabled" checked={form.alertsEnabled} onChange={(v) => set("alertsEnabled", v)} hint="Master switch for all alert channels below." />
        <div className="mt-1 grid sm:grid-cols-2 gap-x-4">
          <Toggle label="In-app" checked={form.notifyInApp} onChange={(v) => set("notifyInApp", v)} />
          <Toggle label="Discord" checked={form.notifyDiscord} onChange={(v) => set("notifyDiscord", v)} />
          <Toggle label="Email" checked={form.notifyEmail} onChange={(v) => set("notifyEmail", v)} />
          <Toggle label="WhatsApp" checked={waCfg.enabled} onChange={(v) => setWa("enabled", v)} hint="To the client's linked group." />
        </div>
        {waCfg.enabled && (
          <div className="mt-1 ml-1 border-l border-border/40 pl-3.5">
            <Toggle label="On new review" checked={waCfg.onNewReview} onChange={(v) => setWa("onNewReview", v)} />
            <Toggle label="On negative review" checked={waCfg.onNegativeReview} onChange={(v) => setWa("onNegativeReview", v)} />
            <Toggle label="On auto-posted reply" checked={waCfg.onAutoPosted} onChange={(v) => setWa("onAutoPosted", v)} />
          </div>
        )}
        <div className="pt-3 flex items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">Negative review = ≤</span>
          <Input type="number" min={1} max={5} value={form.negativeThreshold} onChange={(e) => set("negativeThreshold", Math.max(1, Math.min(5, Number(e.target.value) || 3)))} className="h-8 w-16 text-[13px]" />
          <span className="text-[12.5px] text-muted-foreground">★</span>
        </div>
      </SettingsSection>

      <div className="flex justify-end sticky bottom-0 py-2">
        <Button size="sm" className="h-9 gap-1.5 shadow-lg bg-emerald-600 hover:bg-emerald-500 text-white" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save settings"}</Button>
      </div>
    </div>
  );
}
