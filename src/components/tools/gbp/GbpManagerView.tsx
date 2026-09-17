"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Star, Search, Sparkles, Send, Trash2, Pencil, MessageSquare, MapPin,
  RefreshCw, Link2, Unlink, Settings2, Wand2, Building2, ChevronRight, Inbox,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  listGbpRecords, syncGbpClientAction,
  draftGbpReplyForRecord, postGbpReplyForRecord, deleteGbpReplyForRecord,
  listGbpLinksAction, listUnlinkedGbpLocations, linkGbpLocationAction,
  unlinkGbpLocationAction, suggestGbpMatches, getGbpConfig, updateGbpConfig,
} from "@/actions/gbp";
import type { GbpConfigInput, GbpWhatsappNotify } from "@/lib/gbp/config";
import type { GbpLocation } from "@/lib/gbp/types";
import type { GbpAutomationConfig, GbpLocationLink, GbpReviewRecord } from "@prisma/client";

type ClientLite = { id: string; businessName: string };
type Tab = "reviews" | "locations" | "settings";

/* ---------- small presentation helpers ---------- */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}
// Deterministic hue from the name → stable per-client avatar tint.
function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}
function ratingTone(n: number) {
  if (n >= 4) return { text: "text-emerald-500 dark:text-emerald-400", ring: "ring-emerald-500/25", bg: "bg-emerald-500/12", star: "fill-emerald-400 text-emerald-400" };
  if (n === 3) return { text: "text-amber-500 dark:text-amber-400", ring: "ring-amber-500/25", bg: "bg-amber-500/12", star: "fill-amber-400 text-amber-400" };
  return { text: "text-rose-500 dark:text-rose-400", ring: "ring-rose-500/25", bg: "bg-rose-500/12", star: "fill-rose-400 text-rose-400" };
}
function StarRow({ n }: { n: number }) {
  const tone = ratingTone(n);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} star${n === 1 ? "" : "s"}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={`h-3.5 w-3.5 ${i <= n ? tone.star : "text-muted-foreground/25"}`} />
      ))}
    </span>
  );
}
function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const h = hue(name);
  return (
    <span
      className="inline-grid place-items-center rounded-xl font-semibold shrink-0 ring-1 ring-inset"
      style={{
        width: size, height: size, fontSize: size * 0.34,
        background: `linear-gradient(140deg, hsl(${h} 60% 45% / 0.28), hsl(${(h + 40) % 360} 60% 40% / 0.14))`,
        color: `hsl(${h} 70% 72%)`,
        boxShadow: `inset 0 0 0 1px hsl(${h} 60% 60% / 0.25)`,
      }}
    >
      {initials(name)}
    </span>
  );
}
function fmtDate(d: Date | string | null): string {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const DEFAULT_WA: GbpWhatsappNotify = { enabled: false, onNewReview: false, onNegativeReview: true, onAutoPosted: false };

export function GbpManagerView({ clients }: { clients: ClientLite[] }) {
  const [clientQuery, setClientQuery] = useState("");
  const [selected, setSelected] = useState<ClientLite | null>(null);
  const [tab, setTab] = useState<Tab>("reviews");
  const [records, setRecords] = useState<GbpReviewRecord[]>([]);
  const [links, setLinks] = useState<GbpLocationLink[]>([]);
  const [config, setConfig] = useState<GbpAutomationConfig | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();

  const filteredClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    return q ? clients.filter((c) => c.businessName.toLowerCase().includes(q)) : clients;
  }, [clients, clientQuery]);

  const stats = useMemo(() => {
    const total = records.length;
    const needs = records.filter((r) => r.replyState === "NONE").length;
    const drafted = records.filter((r) => r.replyState === "DRAFTED").length;
    const replied = records.filter((r) => r.replyState === "POSTED").length;
    const rated = records.filter((r) => r.starRating > 0);
    const avg = rated.length ? rated.reduce((s, r) => s + r.starRating, 0) / rated.length : 0;
    return { total, needs, drafted, replied, avg, responseRate: total ? Math.round((replied / total) * 100) : 0 };
  }, [records]);

  function selectClient(c: ClientLite) {
    setSelected(c);
    setTab("reviews");
    setRecords([]); setLinks([]); setConfig(null); setLoaded(false);
    startLoading(async () => {
      const [recs, allLinks, cfg] = await Promise.all([listGbpRecords(c.id), listGbpLinksAction(), getGbpConfig(c.id)]);
      setRecords(recs);
      setLinks(allLinks.filter((l) => l.clientAccountId === c.id));
      setConfig(cfg);
      setLoaded(true);
    });
  }

  function sync() {
    if (!selected) return;
    startBusy(async () => {
      const res = await syncGbpClientAction(selected.id);
      toast.success(`Synced ${res.synced} review${res.synced === 1 ? "" : "s"}${res.created ? `, ${res.created} new` : ""}`);
      setRecords(await listGbpRecords(selected.id));
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
      {/* Client rail */}
      <aside className="rounded-2xl border border-border/60 bg-card/40 overflow-hidden self-start backdrop-blur-sm">
        <div className="p-3 border-b border-border/40">
          <div className="flex items-center justify-between px-1 pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Clients</span>
            <span className="text-[11px] font-semibold tabular-nums text-muted-foreground/70">{filteredClients.length}</span>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} placeholder="Search clients…" className="pl-8 h-9 text-[13px]" />
          </div>
        </div>
        <div className="max-h-[68vh] overflow-y-auto p-1.5">
          {filteredClients.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No clients.</p>
          ) : (
            filteredClients.map((c) => {
              const active = selected?.id === c.id;
              return (
                <button key={c.id} onClick={() => selectClient(c)}
                  className={`group relative w-full text-left flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-all ${active ? "sidebar-active-highlight" : "hover:bg-muted/50 border border-transparent"}`}>
                  {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-full bg-emerald-400" />}
                  <Avatar name={c.businessName} size={30} />
                  <span className={`min-w-0 flex-1 text-[13px] truncate ${active ? "font-semibold" : "font-medium"}`}>{c.businessName}</span>
                  <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-opacity ${active ? "opacity-70 text-emerald-400" : "opacity-0 group-hover:opacity-40"}`} />
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Detail */}
      <section className="min-w-0">
        {!selected ? (
          <EmptyPanel icon={Building2} title="Pick a client" sub="Choose a client on the left to monitor their Google reviews, draft replies, and manage automation." />
        ) : (
          <div className="space-y-5">
            {/* Client header card */}
            <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/40 p-4 backdrop-blur-sm">
              <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full blur-3xl opacity-40 bg-emerald-500/15" />
              <div className="relative flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={selected.businessName} size={44} />
                  <div className="min-w-0">
                    <h2 className="text-[16px] font-bold tracking-tight truncate">{selected.businessName}</h2>
                    <p className="text-[11.5px] text-muted-foreground mt-0.5">
                      {links.length} location{links.length === 1 ? "" : "s"} linked
                      {config?.enabled ? " · automation on" : " · automation off"}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="h-8 gap-1.5 shrink-0" disabled={busy || loading} onClick={sync}>
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                  Sync reviews
                </Button>
              </div>

              {/* Stat strip */}
              {loaded && (
                <div className="relative mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <Stat label="Reviews" value={stats.total} />
                  <Stat label="Avg rating" value={stats.avg ? stats.avg.toFixed(1) : "—"} accent={stats.avg >= 4 ? "emerald" : stats.avg >= 3 ? "amber" : stats.avg ? "rose" : "muted"} icon />
                  <Stat label="Needs reply" value={stats.needs} accent={stats.needs ? "amber" : "muted"} />
                  <Stat label="Response rate" value={`${stats.responseRate}%`} accent={stats.responseRate >= 80 ? "emerald" : "muted"} />
                </div>
              )}
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 border-b border-border/50">
              {([["reviews", "Reviews", MessageSquare], ["locations", "Locations", MapPin], ["settings", "Settings", Settings2]] as const).map(
                ([id, label, Icon]) => (
                  <button key={id} onClick={() => setTab(id)}
                    className={`relative inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[12.5px] font-medium transition-colors ${tab === id ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                    {tab === id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.6)]" />}
                  </button>
                )
              )}
            </div>

            {tab === "reviews" && <ReviewsTab records={records} loading={loading} busy={busy} setRecords={setRecords} onSync={sync} />}
            {tab === "locations" && <LocationsTab clientId={selected.id} links={links} setLinks={setLinks} />}
            {tab === "settings" && config && <SettingsTab clientId={selected.id} config={config} setConfig={setConfig} />}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------- shared bits ---------- */
function EmptyPanel({ icon: Icon, title, sub, action }: { icon: React.ComponentType<{ className?: string }>; title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
        <Icon className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
      </span>
      <p className="mt-3 text-[14px] font-semibold">{title}</p>
      <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">{sub}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

function Stat({ label, value, accent = "muted", icon }: { label: string; value: string | number; accent?: "emerald" | "amber" | "rose" | "muted"; icon?: boolean }) {
  const tone = {
    emerald: "text-emerald-500 dark:text-emerald-400",
    amber: "text-amber-500 dark:text-amber-400",
    rose: "text-rose-500 dark:text-rose-400",
    muted: "text-foreground",
  }[accent];
  return (
    <div className="rounded-xl border border-border/50 bg-background/40 px-3 py-2.5">
      <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 text-[19px] font-bold tabular-nums leading-none inline-flex items-center gap-1 ${tone}`}>
        {icon && <Star className="h-3.5 w-3.5 fill-current" />}
        {value}
      </p>
    </div>
  );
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
      setDrafts((d) => ({ ...d, [r.reviewId]: res.text }));
      setOpenEditor((e) => ({ ...e, [r.reviewId]: true }));
      patch(r.reviewId, { replyState: "DRAFTED", draftText: res.text });
    });
  }
  function post(r: GbpReviewRecord) {
    const text = drafts[r.reviewId] ?? r.draftText ?? "";
    startWork(async () => {
      const res = await postGbpReplyForRecord(r.reviewId, text);
      if ("error" in res) return void toast.error(res.error);
      toast.success("Reply posted to Google");
      setOpenEditor((e) => ({ ...e, [r.reviewId]: false }));
      patch(r.reviewId, { replyState: "POSTED", ownerReplyComment: text });
    });
  }
  function removeReply(r: GbpReviewRecord) {
    startWork(async () => {
      const res = await deleteGbpReplyForRecord(r.reviewId);
      if ("error" in res) return void toast.error(res.error);
      toast.success("Reply deleted");
      patch(r.reviewId, { replyState: "NONE", ownerReplyComment: null, draftText: null });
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
            {label}
            <span className={`tabular-nums text-[10.5px] ${filter === f ? "opacity-80" : "opacity-50"}`}>{count}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl border border-border/40 bg-card/30 animate-pulse" />)}</div>
      ) : shown.length === 0 ? (
        <EmptyPanel icon={Inbox} title="No reviews yet"
          sub={records.length === 0 ? "Sync to pull this client's latest Google reviews." : "Nothing matches this filter."}
          action={records.length === 0 ? <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={onSync}><RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />Sync reviews</Button> : undefined}
        />
      ) : (
        <div className="space-y-3">
          {shown.map((r) => {
            const editing = openEditor[r.reviewId];
            return (
              <div key={r.reviewId} className="group rounded-2xl border border-border/60 bg-card/40 p-4 transition-colors hover:border-border">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <Avatar name={r.reviewer} size={38} />
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold truncate">{r.reviewer}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <StarRow n={r.starRating} />
                        <span className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(r.reviewCreateTime)}</span>
                      </div>
                    </div>
                  </div>
                  {r.replyState === "POSTED" ? (
                    <Pill tone="emerald">Replied</Pill>
                  ) : r.replyState === "DRAFTED" ? (
                    <Pill tone="sky">Drafted</Pill>
                  ) : (
                    <Pill tone="amber">Needs reply</Pill>
                  )}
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
                      <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={disabled}
                        onClick={() => { setDrafts((d) => ({ ...d, [r.reviewId]: r.ownerReplyComment ?? "" })); setOpenEditor((e) => ({ ...e, [r.reviewId]: true })); }}>
                        <Pencil className="h-3.5 w-3.5" />Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-destructive" disabled={disabled} onClick={() => removeReply(r)}>
                        <Trash2 className="h-3.5 w-3.5" />Delete
                      </Button>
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
                      <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={disabled} onClick={() => draft(r)}>
                        <Sparkles className="h-3.5 w-3.5" />{r.replyState === "DRAFTED" ? "Re-draft (AI)" : "Draft reply (AI)"}
                      </Button>
                      {r.replyState === "DRAFTED" && (
                        <Button size="sm" className="h-8 gap-1.5" disabled={disabled}
                          onClick={() => { setDrafts((d) => ({ ...d, [r.reviewId]: r.draftText ?? "" })); setOpenEditor((e) => ({ ...e, [r.reviewId]: true })); }}>
                          <Send className="h-3.5 w-3.5" />Review &amp; post
                        </Button>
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

function Pill({ tone, children }: { tone: "emerald" | "amber" | "sky"; children: React.ReactNode }) {
  const map = {
    emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
    amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
    sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-sky-500/25",
  }[tone];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${map}`}>{children}</span>;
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
      setLinks((ls) => [...ls, l]);
      setUnlinked((u) => (u ? u.filter((x) => x.name !== loc.name) : u));
      toast.success(`Linked ${loc.title}`);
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
        const loc = all.find((l) => l.name === s.locationName);
        if (!loc) continue;
        const l = await linkGbpLocationAction(loc.name, clientId, loc.title, loc.address);
        setLinks((ls) => (ls.some((x) => x.locationName === l.locationName) ? ls : [...ls, l]));
        n++;
      }
      setUnlinked(null);
      toast.success(`Auto-linked ${n} location${n === 1 ? "" : "s"}`);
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
                <Avatar name={l.title ?? "?"} size={30} />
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
                    <Avatar name={loc.title} size={30} />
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
    <label className="flex items-start gap-3 py-1.5 cursor-pointer group">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`mt-0.5 relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-emerald-500" : "bg-muted-foreground/25"}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`} />
      </button>
      <span className="min-w-0">
        <span className="text-[13px] font-medium">{label}</span>
        {hint && <span className="block text-[11.5px] text-muted-foreground leading-relaxed">{hint}</span>}
      </span>
    </label>
  );
}
function SettingsSection({ title, icon: Icon, children }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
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
                className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${form.replyMode === m ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="text-[12.5px] text-muted-foreground">Auto-post only reviews ≥</span>
            <Input type="number" min={1} max={5} value={form.autoPostMinStars} onChange={(e) => set("autoPostMinStars", Math.max(1, Math.min(5, Number(e.target.value) || 4)))} className="h-8 w-16 text-[13px]" />
            <span className="text-[12.5px] text-muted-foreground">★</span>
          </div>
          <p className="mt-2 text-[11.5px] text-amber-600/90 dark:text-amber-400/80 bg-amber-500/[0.07] rounded-lg px-3 py-2 ring-1 ring-inset ring-amber-500/15">
            Reviews at or below the negative threshold are always held for a manual reply — never auto-posted.
          </p>
        </div>
      </SettingsSection>

      <SettingsSection title="Reply voice" icon={Sparkles}>
        <div className="space-y-2.5">
          <div>
            <label className="text-[12.5px] text-muted-foreground">Signature</label>
            <Input value={form.signature ?? ""} onChange={(e) => set("signature", e.target.value || null)} placeholder="— The Founders Team" className="mt-1 h-9 text-[13px]" />
          </div>
          <div>
            <label className="text-[12.5px] text-muted-foreground">Style / do &amp; don&apos;t rules</label>
            <Textarea value={form.replyInstructions ?? ""} onChange={(e) => set("replyInstructions", e.target.value || null)} rows={3} placeholder="Never mention pricing. Keep it friendly and local." className="mt-1 text-[13px]" />
          </div>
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
        <Button size="sm" className="h-9 gap-1.5 shadow-lg" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save settings"}</Button>
      </div>
    </div>
  );
}
