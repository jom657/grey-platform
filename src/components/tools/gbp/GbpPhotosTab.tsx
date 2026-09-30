"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { Check, X, RotateCcw, Undo2, Download, ExternalLink, Loader2, Images } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LsaPanel } from "@/components/lsa/lsa-ui";
import {
  listPhotoCandidates, getPhotoPanelState, setPhotoEnrollment, approvePhotos,
  rejectPhoto, retryPhoto, restorePhoto, updatePhoto,
} from "@/actions/photos";

type Panel = Awaited<ReturnType<typeof getPhotoPanelState>>;
type Filter = "pending" | "published" | "held" | "rejected" | "all";
type UsageKey = "servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding";

const FILTERS: [Filter, string][] = [
  ["pending", "Pending"], ["published", "Published"], ["held", "Held"], ["rejected", "Rejected"], ["all", "All"],
];
const USAGE: [UsageKey, string][] = [
  ["servicePage", "Service page"], ["lsa", "LSA"], ["social", "Social/Reel"], ["blogPr", "Blog/PR"], ["linkBuilding", "Link building"],
];
const STATUS: Record<string, [string, string]> = {
  PENDING_APPROVAL: ["Pending", "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25"],
  PUBLISHING: ["Publishing", "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25"],
  PUBLISHED: ["Published", "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"],
  PARTIAL: ["Partial", "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25"],
  FAILED: ["Failed", "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"],
  HELD: ["Held", "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25"],
  REJECTED_AI: ["Rejected by AI", "bg-muted text-muted-foreground ring-border/60"],
  REJECTED_TEAM: ["Rejected", "bg-muted text-muted-foreground ring-border/60"],
};
const REASON: Record<string, string> = {
  IDENTIFYING: "Customer detail visible", NOT_WORK: "Not job work", LOW_QUALITY: "Low quality", DUPLICATE: "Duplicate",
};

function inFilter(c: PhotoCandidate, f: Filter): boolean {
  switch (f) {
    case "pending": return c.status === "PENDING_APPROVAL";
    case "published": return ["PUBLISHED", "PARTIAL", "PUBLISHING", "FAILED"].includes(c.status);
    case "held": return c.status === "HELD";
    case "rejected": return c.status === "REJECTED_AI" || c.status === "REJECTED_TEAM";
    default: return true;
  }
}
const fileId = (c: PhotoCandidate) => c.optimizedFileId ?? c.sourceFileId;
const thumbUrl = (c: PhotoCandidate) => `https://drive.google.com/thumbnail?id=${fileId(c)}&sz=w160`;
const viewUrl = (c: PhotoCandidate) => `https://drive.google.com/file/d/${fileId(c)}/view`;
const issueOf = (c: PhotoCandidate) =>
  (c.rejectReason ? REASON[c.rejectReason] : null) ?? c.error ?? ([c.gbpError, c.wpError].filter(Boolean).join(" · ") || null);

/* Results of the Photo Optimization automation for one client. Configuration
   lives on the Automations page; only the per-client on/off switch is here. */
export function GbpPhotosTab({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<PhotoCandidate[] | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, startBusy] = useTransition();

  const reload = useCallback(async () => {
    const [r, p] = await Promise.all([listPhotoCandidates(clientId), getPhotoPanelState(clientId)]);
    setRows(r);
    setPanel(p);
    setSelected(new Set());
  }, [clientId]);

  useEffect(() => {
    let live = true;
    Promise.all([listPhotoCandidates(clientId), getPhotoPanelState(clientId)]).then(([r, p]) => {
      if (live) { setRows(r); setPanel(p); }
    });
    return () => { live = false; };
  }, [clientId]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { pending: 0, published: 0, held: 0, rejected: 0, all: 0 };
    for (const r of rows ?? []) for (const [f] of FILTERS) if (inFilter(r, f)) c[f] += 1;
    return c;
  }, [rows]);
  const shown = useMemo(() => (rows ?? []).filter((r) => inFilter(r, filter)), [rows, filter]);

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startBusy(async () => {
      const res = await fn();
      if (res.ok) toast.success(success);
      else toast.error(res.error ?? "Something went wrong");
      await reload();
    });
  }
  function approve(ids: string[]) {
    startBusy(async () => {
      const res = await approvePhotos(ids);
      const bad = res.results.filter((r) => r.status !== "PUBLISHED");
      if (bad.length) toast.warning(`${ids.length - bad.length} published, ${bad.length} need attention`);
      else toast.success(ids.length === 1 ? "Published to GBP" : `${ids.length} photos published`);
      await reload();
    });
  }
  function setUsage(r: PhotoCandidate, key: UsageKey, value: boolean) {
    const usage = { ...((r.usage as Record<string, boolean> | null) ?? {}), [key]: value };
    setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, usage } : x)) ?? null);
    updatePhoto(r.id, { usage: { [key]: value } }).then((res) => { if (!res.ok) toast.error(res.error); });
  }
  function saveText(r: PhotoCandidate, field: "altText" | "caption" | "notes", value: string) {
    if (value === (r[field] ?? "")) return;
    updatePhoto(r.id, { [field]: value }).then((res) => {
      if (!res.ok) toast.error(res.error);
      else setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, [field]: value } : x)) ?? null);
    });
  }
  function exportCsv() {
    const head = ["#", "File Name", "Image Link", "Service", "Location", "Alt Text", "Caption", "Keywords", "Date Added", "Status",
      "Website/Gallery", "GBP Post", ...USAGE.map(([, l]) => l), "Notes/URL Where Used"];
    const lines = shown.map((r, i) => {
      const u = (r.usage as Record<string, boolean> | null) ?? {};
      return [i + 1, r.filename ?? r.sourceName ?? "", viewUrl(r), r.service ?? "", r.city ? `${r.city}, ${r.state}` : "",
        r.altText ?? "", r.caption ?? "", r.keywords ?? "", format(new Date(r.createdAt), "yyyy-MM-dd"), STATUS[r.status][0],
        r.wpMediaId ? "TRUE" : "FALSE", r.gbpMediaName ? "TRUE" : "FALSE", ...USAGE.map(([k]) => (u[k] ? "TRUE" : "FALSE")), r.notes ?? ""];
    });
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `photos-${filter}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!rows || !panel) {
    return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  const switchDisabled = busy || !panel.automation || (!panel.enrolled && !panel.hasContext);
  const switchHint = !panel.automation
    ? "The Photo Optimization automation isn't set up yet."
    : !panel.hasContext && !panel.enrolled
      ? "Add this client's AI Context first (Clients page → Brain)."
      : panel.enrolled ? "Runs on the automation's schedule. Click to turn off for this client." : "Turn on monthly photo optimization for this client.";

  return (
    <div className="space-y-4">
      <LsaPanel bodyClassName="p-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <label className="inline-flex items-center gap-2.5 cursor-pointer">
                <Switch
                  checked={panel.enrolled}
                  disabled={switchDisabled}
                  onCheckedChange={(v) => act(() => setPhotoEnrollment(clientId, v), v ? "Photo automation on for this client" : "Photo automation off for this client")}
                />
                <span className="text-[13px] font-semibold">Photo automation {panel.enrolled ? "on" : "off"}</span>
              </label>
            </TooltipTrigger>
            <TooltipContent className="max-w-[260px]">{switchHint}</TooltipContent>
          </Tooltip>
          <span className="text-[12.5px] text-muted-foreground">{panel.autoPublish ? "Auto-publish" : "Approval required"}</span>
          <span className="text-[12.5px] text-muted-foreground min-w-0">
            {panel.lastRun ? (
              <>
                Last run {formatDistanceToNow(new Date(panel.lastRun.at), { addSuffix: true })}
                {panel.lastRun.headline && (
                  <>: <span className={panel.lastRun.ok ? "text-foreground" : "text-rose-600 dark:text-rose-300"}>{panel.lastRun.headline}</span></>
                )}
              </>
            ) : "Not run yet"}
          </span>
          {panel.automation?.enabled && panel.automation.nextRunAt && (
            <span className="text-[12.5px] text-muted-foreground">Next run {format(new Date(panel.automation.nextRunAt), "MMM d")}</span>
          )}
          <Link href="/automations/photo-optimization" className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
            Manage in Automations <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </LsaPanel>

      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map(([f, label]) => (
          <button key={f} onClick={() => { setFilter(f); setSelected(new Set()); }}
            className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
            {label} <span className="tabular-nums opacity-70">{counts[f]}</span>
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          {filter === "pending" && selected.size > 0 && (
            <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={busy} onClick={() => approve([...selected])}>
              <Check className="h-3.5 w-3.5" />Approve {selected.size}
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={exportCsv} disabled={shown.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
            <Images className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">{filter === "pending" ? "Nothing waiting for approval" : "No photos here yet"}</p>
          <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">
            {panel.enrolled
              ? "New picks appear after the next run. Use Run now on the Automations page to test it."
              : "Turn the photo automation on for this client to start."}
          </p>
        </div>
      ) : (
        <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[1600px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
                {filter === "pending" && (
                  <th className="p-2.5 w-8">
                    <Checkbox
                      aria-label="Select all"
                      checked={selected.size === shown.length}
                      onCheckedChange={(v) => setSelected(v ? new Set(shown.map((r) => r.id)) : new Set())}
                    />
                  </th>
                )}
                <th className="p-2.5 w-8">#</th>
                <th className="p-2.5">File name</th>
                <th className="p-2.5">Service</th>
                <th className="p-2.5">Location</th>
                <th className="p-2.5 w-[230px]">Alt text</th>
                <th className="p-2.5 w-[280px]">Caption</th>
                <th className="p-2.5">Keywords</th>
                <th className="p-2.5">Added</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5 text-center">Website</th>
                <th className="p-2.5 text-center">GBP</th>
                {USAGE.map(([k, l]) => <th key={k} className="p-2.5 text-center whitespace-nowrap">{l}</th>)}
                <th className="p-2.5 w-[200px]">Notes / URL</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                const usage = (r.usage as Record<string, boolean> | null) ?? {};
                const editable = r.status === "PENDING_APPROVAL";
                const issue = issueOf(r);
                const [label, chip] = STATUS[r.status];
                return (
                  <tr key={r.id} className="border-t border-border/50 align-top hover:bg-muted/30">
                    {filter === "pending" && (
                      <td className="p-2.5">
                        <Checkbox
                          aria-label="Select photo"
                          checked={selected.has(r.id)}
                          onCheckedChange={(v) => {
                            const n = new Set(selected);
                            if (v) n.add(r.id); else n.delete(r.id);
                            setSelected(n);
                          }}
                        />
                      </td>
                    )}
                    <td className="p-2.5 tabular-nums text-muted-foreground">{i + 1}</td>
                    <td className="p-2.5">
                      <a href={viewUrl(r)} target="_blank" rel="noreferrer" className="group flex items-center gap-2.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={thumbUrl(r)} alt="" loading="lazy" className="h-11 w-16 shrink-0 rounded-md object-cover bg-muted ring-1 ring-border/50" />
                        <span className="max-w-[240px] truncate font-medium group-hover:underline">{r.filename ?? r.sourceName ?? r.sourceFileId}</span>
                      </a>
                    </td>
                    <td className="p-2.5 whitespace-nowrap">{r.service ?? "—"}</td>
                    <td className="p-2.5 whitespace-nowrap">{r.city ? `${r.city}, ${r.state}` : "—"}</td>
                    <td className="p-2.5">
                      {editable ? (
                        <Input key={`alt-${r.id}-${r.altText}`} className="h-8 text-[12.5px]" defaultValue={r.altText ?? ""} onBlur={(e) => saveText(r, "altText", e.target.value)} />
                      ) : r.altText ?? "—"}
                    </td>
                    <td className="p-2.5">
                      {editable ? (
                        <Input key={`cap-${r.id}-${r.caption}`} className="h-8 text-[12.5px]" defaultValue={r.caption ?? ""} onBlur={(e) => saveText(r, "caption", e.target.value)} />
                      ) : <span className="line-clamp-2">{r.caption ?? "—"}</span>}
                    </td>
                    <td className="p-2.5 text-muted-foreground"><span className="line-clamp-2">{r.keywords ?? "—"}</span></td>
                    <td className="p-2.5 whitespace-nowrap tabular-nums text-muted-foreground">{format(new Date(r.createdAt), "MMM d, yyyy")}</td>
                    <td className="p-2.5">
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${chip}`}>{label}</span>
                      {issue && <p className="mt-1 max-w-[190px] text-[11px] text-muted-foreground line-clamp-2" title={issue}>{issue}</p>}
                    </td>
                    <td className="p-2.5 text-center">
                      {r.wpUrl ? (
                        <a href={r.wpUrl} target="_blank" rel="noreferrer" title="Open on the website" className="inline-flex text-emerald-600 dark:text-emerald-400"><Check className="h-4 w-4" /></a>
                      ) : <span className="text-muted-foreground/60">—</span>}
                    </td>
                    <td className="p-2.5 text-center">
                      {r.gbpMediaName ? <Check className="inline h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : <span className="text-muted-foreground/60">—</span>}
                    </td>
                    {USAGE.map(([k, l]) => (
                      <td key={k} className="p-2.5 text-center">
                        <Checkbox aria-label={l} checked={!!usage[k]} onCheckedChange={(v) => setUsage(r, k, !!v)} />
                      </td>
                    ))}
                    <td className="p-2.5">
                      <Input key={`notes-${r.id}-${r.notes}`} className="h-8 text-[12.5px]" placeholder="Where it's used…" defaultValue={r.notes ?? ""} onBlur={(e) => saveText(r, "notes", e.target.value)} />
                    </td>
                    <td className="p-2.5 whitespace-nowrap text-right">
                      {r.status === "PENDING_APPROVAL" && (
                        <>
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-emerald-600 dark:text-emerald-400" disabled={busy} title="Approve and publish" onClick={() => approve([r.id])}><Check className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600 dark:text-rose-300" disabled={busy} title="Reject" onClick={() => act(() => rejectPhoto(r.id), "Photo rejected")}><X className="h-4 w-4" /></Button>
                        </>
                      )}
                      {(r.status === "PARTIAL" || r.status === "FAILED") && (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} title="Retry" onClick={() => act(() => retryPhoto(r.id), "Retried")}><RotateCcw className="h-4 w-4" /></Button>
                      )}
                      {(r.status === "REJECTED_AI" || r.status === "REJECTED_TEAM") && (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} title="Restore: reconsidered on the next run" onClick={() => act(() => restorePhoto(r.id), "Restored for the next run")}><Undo2 className="h-4 w-4" /></Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
