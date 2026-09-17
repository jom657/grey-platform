"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Star, Search, Sparkles, Send, Trash2, Pencil, MessageSquare, MapPin,
  RefreshCw, Link2, Unlink, Settings2, Wand2,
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

function StarRow({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} star${n === 1 ? "" : "s"}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={`h-3.5 w-3.5 ${i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} />
      ))}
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
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();

  const filteredClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) => c.businessName.toLowerCase().includes(q));
  }, [clients, clientQuery]);

  function selectClient(c: ClientLite) {
    setSelected(c);
    setTab("reviews");
    setRecords([]);
    setLinks([]);
    setConfig(null);
    startLoading(async () => {
      const [recs, allLinks, cfg] = await Promise.all([
        listGbpRecords(c.id),
        listGbpLinksAction(),
        getGbpConfig(c.id),
      ]);
      setRecords(recs);
      setLinks(allLinks.filter((l) => l.clientAccountId === c.id));
      setConfig(cfg);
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
      {/* Client list */}
      <aside className="rounded-2xl border border-border/60 bg-card/40 overflow-hidden self-start">
        <div className="p-3 border-b border-border/40">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} placeholder="Search clients…" className="pl-8 h-9 text-[13px]" />
          </div>
        </div>
        <div className="max-h-[70vh] overflow-y-auto">
          {filteredClients.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No clients.</p>
          ) : (
            filteredClients.map((c) => (
              <button key={c.id} onClick={() => selectClient(c)}
                className={`w-full text-left px-4 py-3 border-b border-border/30 transition-colors hover:bg-muted/50 ${selected?.id === c.id ? "bg-muted/70" : ""}`}>
                <p className="text-[13px] font-medium truncate">{c.businessName}</p>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Detail */}
      <section className="min-w-0">
        {!selected ? (
          <div className="rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
            <MessageSquare className="mx-auto h-6 w-6 text-muted-foreground/40" />
            <p className="mt-2 text-[13px] text-muted-foreground">Pick a client to manage their reviews.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-[15px] font-semibold tracking-tight truncate">{selected.businessName}</h2>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy || loading} onClick={sync}>
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                  Sync reviews
                </Button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 border-b border-border/50">
              {([["reviews", "Reviews", MessageSquare], ["locations", "Locations", MapPin], ["settings", "Settings", Settings2]] as const).map(
                ([id, label, Icon]) => (
                  <button key={id} onClick={() => setTab(id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium border-b-2 -mb-px transition-colors ${tab === id ? "border-emerald-500 text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                )
              )}
            </div>

            {tab === "reviews" && <ReviewsTab records={records} loading={loading} busy={busy} setRecords={setRecords} />}
            {tab === "locations" && <LocationsTab clientId={selected.id} links={links} setLinks={setLinks} />}
            {tab === "settings" && config && <SettingsTab clientId={selected.id} config={config} setConfig={setConfig} />}
          </div>
        )}
      </section>
    </div>
  );
}

// --------------------------------------------------------------------------- Reviews tab
function ReviewsTab({ records, loading, busy, setRecords }: {
  records: GbpReviewRecord[]; loading: boolean; busy: boolean;
  setRecords: React.Dispatch<React.SetStateAction<GbpReviewRecord[]>>;
}) {
  const [filter, setFilter] = useState<"all" | "needs" | "drafted">("all");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [openEditor, setOpenEditor] = useState<Record<string, boolean>>({});
  const [work, startWork] = useTransition();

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

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        {(["all", "needs", "drafted"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
            {f === "all" ? "All" : f === "needs" ? "Needs reply" : "Drafted"}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-[12.5px] text-muted-foreground px-1 py-8 text-center">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground px-1 py-8 text-center">No reviews to show. Click “Sync reviews” to pull the latest.</p>
      ) : (
        shown.map((r) => {
          const editing = openEditor[r.reviewId];
          return (
            <div key={r.reviewId} className="rounded-2xl border border-border/60 bg-card/40 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium truncate">{r.reviewer}</p>
                  <div className="mt-0.5 flex items-center gap-2">
                    <StarRow n={r.starRating} />
                    <span className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(r.reviewCreateTime)}</span>
                  </div>
                </div>
                {r.replyState === "POSTED" ? (
                  <span className="shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25">Replied</span>
                ) : r.replyState === "DRAFTED" ? (
                  <span className="shrink-0 rounded-full bg-sky-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-sky-600 dark:text-sky-400 ring-1 ring-inset ring-sky-500/25">Drafted</span>
                ) : (
                  <span className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25">Needs reply</span>
                )}
              </div>

              {r.comment && <p className="mt-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words">{r.comment}</p>}

              {r.replyState === "POSTED" && r.ownerReplyComment && !editing && (
                <div className="mt-3 rounded-xl bg-muted/60 px-3.5 py-2.5 ring-1 ring-inset ring-border/50">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Your reply</p>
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
        })
      )}
    </div>
  );
}

// --------------------------------------------------------------------------- Locations tab
function LocationsTab({ clientId, links, setLinks }: {
  clientId: string; links: GbpLocationLink[]; setLinks: React.Dispatch<React.SetStateAction<GbpLocationLink[]>>;
}) {
  const [unlinked, setUnlinked] = useState<GbpLocation[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, startBusy] = useTransition();

  function loadUnlinked() {
    startBusy(async () => setUnlinked(await listUnlinkedGbpLocations()));
  }
  function link(loc: GbpLocation) {
    startBusy(async () => {
      const l = await linkGbpLocationAction(loc.name, clientId, loc.title, loc.address);
      setLinks((ls) => [...ls, l]);
      setUnlinked((u) => (u ? u.filter((x) => x.name !== loc.name) : u));
      toast.success(`Linked ${loc.title}`);
    });
  }
  function unlink(l: GbpLocationLink) {
    startBusy(async () => {
      await unlinkGbpLocationAction(l.locationName);
      setLinks((ls) => ls.filter((x) => x.locationName !== l.locationName));
      toast.success("Unlinked");
    });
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
          <h3 className="text-[13px] font-semibold">Linked locations ({links.length})</h3>
          <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={busy} onClick={autoMatch}>
            <Wand2 className="h-3.5 w-3.5" />Auto-match
          </Button>
        </div>
        <div className="mt-2 rounded-2xl border border-border/60 bg-card/40 divide-y divide-border/30">
          {links.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No locations linked yet.</p>
          ) : (
            links.map((l) => (
              <div key={l.locationName} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium truncate">{l.title ?? l.locationName}</p>
                  {l.address && <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1 truncate"><MapPin className="h-3 w-3 shrink-0" />{l.address}</p>}
                </div>
                <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-destructive shrink-0" disabled={busy} onClick={() => unlink(l)}>
                  <Unlink className="h-3.5 w-3.5" />Unlink
                </Button>
              </div>
            ))
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Add a location</h3>
          <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={busy} onClick={loadUnlinked}>
            <Link2 className="h-3.5 w-3.5" />{unlinked ? "Reload" : "Load unlinked"}
          </Button>
        </div>
        {unlinked && (
          <div className="mt-2 space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search unlinked locations…" className="pl-8 h-9 text-[13px]" />
            </div>
            <div className="rounded-2xl border border-border/60 bg-card/40 divide-y divide-border/30 max-h-[50vh] overflow-y-auto">
              {shownUnlinked.length === 0 ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No unlinked locations match.</p>
              ) : (
                shownUnlinked.map((loc) => (
                  <div key={loc.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium truncate">{loc.title}</p>
                      {loc.address && <p className="text-[11px] text-muted-foreground truncate">{loc.address}</p>}
                    </div>
                    <Button size="sm" variant="outline" className="h-7 gap-1.5 shrink-0" disabled={busy} onClick={() => link(loc)}>
                      <Link2 className="h-3.5 w-3.5" />Link
                    </Button>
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

// --------------------------------------------------------------------------- Settings tab
function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start gap-2.5 py-1.5 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 accent-emerald-500 h-4 w-4" />
      <span className="min-w-0">
        <span className="text-[13px]">{label}</span>
        {hint && <span className="block text-[11.5px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

function SettingsTab({ clientId, config, setConfig }: {
  clientId: string; config: GbpAutomationConfig; setConfig: React.Dispatch<React.SetStateAction<GbpAutomationConfig | null>>;
}) {
  const wa = (config.notifyWhatsapp as GbpWhatsappNotify | null) ?? DEFAULT_WA;
  const [form, setForm] = useState<GbpConfigInput>({
    enabled: config.enabled,
    monitorEnabled: config.monitorEnabled,
    replyMode: config.replyMode,
    autoPostMinStars: config.autoPostMinStars,
    signature: config.signature,
    replyInstructions: config.replyInstructions,
    alertsEnabled: config.alertsEnabled,
    notifyDiscord: config.notifyDiscord,
    notifyInApp: config.notifyInApp,
    notifyEmail: config.notifyEmail,
    notifyWhatsapp: wa,
    negativeThreshold: config.negativeThreshold,
    timezone: config.timezone,
  });
  const [saving, startSaving] = useTransition();

  function set<K extends keyof GbpConfigInput>(k: K, v: GbpConfigInput[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }
  function setWa<K extends keyof GbpWhatsappNotify>(k: K, v: GbpWhatsappNotify[K]) {
    setForm((f) => ({ ...f, notifyWhatsapp: { ...(f.notifyWhatsapp ?? DEFAULT_WA), [k]: v } }));
  }
  function save() {
    startSaving(async () => {
      const updated = await updateGbpConfig(clientId, form);
      setConfig(updated);
      toast.success("Settings saved");
    });
  }

  const waCfg = form.notifyWhatsapp ?? DEFAULT_WA;

  return (
    <div className="space-y-5 max-w-2xl">
      <section className="rounded-2xl border border-border/60 bg-card/40 p-4 space-y-1">
        <h3 className="text-[13px] font-semibold mb-1">Automation</h3>
        <Toggle label="Enabled" checked={form.enabled} onChange={(v) => set("enabled", v)} hint="Master switch. When off, nothing runs for this client." />
        <Toggle label="Background monitoring" checked={form.monitorEnabled} onChange={(v) => set("monitorEnabled", v)} hint="Poll for new reviews on a schedule (Phase 2)." />
        <div className="pt-2">
          <p className="text-[12.5px] font-medium mb-1.5">Reply mode</p>
          <div className="flex gap-1.5">
            {(["MANUAL", "AUTO_DRAFT", "AUTO_POST"] as const).map((m) => (
              <button key={m} onClick={() => set("replyMode", m)}
                className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${form.replyMode === m ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
                {m === "MANUAL" ? "Manual" : m === "AUTO_DRAFT" ? "Auto-draft" : "Auto-post"}
              </button>
            ))}
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <span className="text-[12.5px] text-muted-foreground">Auto-post only reviews ≥</span>
            <Input type="number" min={1} max={5} value={form.autoPostMinStars}
              onChange={(e) => set("autoPostMinStars", Math.max(1, Math.min(5, Number(e.target.value) || 4)))}
              className="h-8 w-16 text-[13px]" />
            <span className="text-[12.5px] text-muted-foreground">★</span>
          </div>
          <p className="mt-1.5 text-[11.5px] text-muted-foreground">Reviews at or below the negative threshold are always held for a manual reply.</p>
        </div>
      </section>

      <section className="rounded-2xl border border-border/60 bg-card/40 p-4 space-y-2">
        <h3 className="text-[13px] font-semibold">Reply voice</h3>
        <div>
          <label className="text-[12.5px] text-muted-foreground">Signature</label>
          <Input value={form.signature ?? ""} onChange={(e) => set("signature", e.target.value || null)} placeholder="— The Founders Team" className="mt-1 h-9 text-[13px]" />
        </div>
        <div>
          <label className="text-[12.5px] text-muted-foreground">Style / do &amp; don&apos;t rules</label>
          <Textarea value={form.replyInstructions ?? ""} onChange={(e) => set("replyInstructions", e.target.value || null)} rows={3} placeholder="Never mention pricing. Keep it friendly and local." className="mt-1 text-[13px]" />
        </div>
        <p className="text-[11.5px] text-muted-foreground">The client&apos;s Client Brain is also used automatically for brand context.</p>
      </section>

      <section className="rounded-2xl border border-border/60 bg-card/40 p-4 space-y-1">
        <h3 className="text-[13px] font-semibold mb-1">Alerts</h3>
        <Toggle label="Alerts enabled" checked={form.alertsEnabled} onChange={(v) => set("alertsEnabled", v)} hint="Master switch for all alert channels below." />
        <Toggle label="In-app" checked={form.notifyInApp} onChange={(v) => set("notifyInApp", v)} />
        <Toggle label="Discord" checked={form.notifyDiscord} onChange={(v) => set("notifyDiscord", v)} />
        <Toggle label="Email" checked={form.notifyEmail} onChange={(v) => set("notifyEmail", v)} />
        <Toggle label="WhatsApp" checked={waCfg.enabled} onChange={(v) => setWa("enabled", v)} hint="Send to the client's linked WhatsApp group." />
        {waCfg.enabled && (
          <div className="ml-6 border-l border-border/40 pl-3">
            <Toggle label="On new review" checked={waCfg.onNewReview} onChange={(v) => setWa("onNewReview", v)} />
            <Toggle label="On negative review" checked={waCfg.onNegativeReview} onChange={(v) => setWa("onNegativeReview", v)} />
            <Toggle label="On auto-posted reply" checked={waCfg.onAutoPosted} onChange={(v) => setWa("onAutoPosted", v)} />
          </div>
        )}
        <div className="pt-2 flex items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">Negative review = ≤</span>
          <Input type="number" min={1} max={5} value={form.negativeThreshold}
            onChange={(e) => set("negativeThreshold", Math.max(1, Math.min(5, Number(e.target.value) || 3)))}
            className="h-8 w-16 text-[13px]" />
          <span className="text-[12.5px] text-muted-foreground">★</span>
        </div>
      </section>

      <div className="flex justify-end">
        <Button size="sm" className="h-9 gap-1.5" disabled={saving} onClick={save}>
          {saving ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </div>
  );
}
