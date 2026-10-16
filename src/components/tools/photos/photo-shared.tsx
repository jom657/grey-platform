"use client";

import { Globe, MapPin, RotateCcw, Undo2, Check, X, ShieldCheck } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Button } from "@/components/ui/button";

export type Filter = "pending" | "published" | "held" | "rejected" | "all";
export type UsageKey = "servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding";
export type TextField = "altText" | "caption" | "notes";

export const FILTERS: [Filter, string][] = [
  ["pending", "Pending"],
  ["published", "Published"],
  ["held", "Held"],
  ["rejected", "Rejected"],
  ["all", "All"],
];
export const USAGE: [UsageKey, string][] = [
  ["servicePage", "Service page"],
  ["lsa", "LSA"],
  ["social", "Social/Reel"],
  ["blogPr", "Blog/PR"],
  ["linkBuilding", "Link building"],
];
export const STATUS: Record<string, [string, string]> = {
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
  IDENTIFYING: "Customer detail visible",
  NOT_WORK: "Not job work",
  LOW_QUALITY: "Low quality",
  DUPLICATE: "Duplicate",
};

export function inFilter(c: PhotoCandidate, f: Filter): boolean {
  switch (f) {
    case "pending":
      return c.status === "PENDING_APPROVAL";
    case "published":
      return ["PUBLISHED", "PARTIAL", "PUBLISHING", "FAILED"].includes(c.status);
    case "held":
      return c.status === "HELD";
    case "rejected":
      return c.status === "REJECTED_AI" || c.status === "REJECTED_TEAM";
    default:
      return true;
  }
}

const fileId = (c: PhotoCandidate) => c.optimizedFileId ?? c.sourceFileId;
/** Drive rendition at a given width (works for HEIC sources too). */
export const imageUrl = (c: PhotoCandidate, width: number) => `https://drive.google.com/thumbnail?id=${fileId(c)}&sz=w${width}`;
export const viewUrl = (c: PhotoCandidate) => `https://drive.google.com/file/d/${fileId(c)}/view`;
export const photoName = (c: PhotoCandidate) => c.filename ?? c.sourceName ?? c.sourceFileId;
export const issueOf = (c: PhotoCandidate) =>
  (c.rejectReason ? [REASON[c.rejectReason], c.rejectNote].filter(Boolean).join(": ") : null) ??
  c.error ??
  ([c.gbpError, c.wpError].filter(Boolean).join(" · ") || null);
export const usageOf = (c: PhotoCandidate) => (c.usage as Record<string, boolean> | null) ?? {};
export const keywordsOf = (c: PhotoCandidate) =>
  (c.keywords ?? "")
    .split(/[,;\n]+/)
    .map((k) => k.trim())
    .filter(Boolean);

/** Everything a view needs to act on a photo; implemented once in PhotoResultsTable. */
export type PhotoHandlers = {
  busy: boolean;
  approve: (ids: string[]) => void;
  reject: (id: string) => void;
  retry: (id: string) => void;
  restore: (id: string) => void;
  /** Open the Approve anyway dialog for a rejected photo. */
  approveAnyway: (c: PhotoCandidate) => void;
  setUsage: (r: PhotoCandidate, key: UsageKey, value: boolean) => void;
  saveText: (r: PhotoCandidate, field: TextField, value: string) => void;
  preview: (id: string) => void;
};

export function StatusChip({ c }: { c: PhotoCandidate }) {
  const [label, chip] = STATUS[c.status] ?? [c.status, "bg-muted text-muted-foreground ring-border/60"];
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${chip}`}>
      {label}
    </span>
  );
}

/** Website / GBP: a link chip when published there, a muted chip otherwise. */
export function PublishedTo({ c }: { c: PhotoCandidate }) {
  const on = "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25 hover:bg-emerald-500/20";
  const off = "text-muted-foreground/70 ring-border/50";
  const base = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset";
  return (
    <div className="flex flex-wrap gap-1">
      {c.wpUrl ? (
        <a href={c.wpUrl} target="_blank" rel="noreferrer" title="Open on the website" className={`${base} ${on}`}>
          <Globe className="h-3 w-3" />
          Website
        </a>
      ) : (
        <span className={`${base} ${off}`} title="Not on the website">
          <Globe className="h-3 w-3" />
          Website
        </span>
      )}
      <span className={`${base} ${c.gbpMediaName ? on : off}`} title={c.gbpMediaName ? "On Google Business Profile" : "Not on GBP"}>
        <MapPin className="h-3 w-3" />
        GBP
      </span>
    </div>
  );
}

/** The 5 "where it's used" flags as toggle chips. */
export function UsageChips({ c, onToggle }: { c: PhotoCandidate; onToggle: (key: UsageKey, value: boolean) => void }) {
  const u = usageOf(c);
  return (
    <div className="flex flex-wrap gap-1">
      {USAGE.map(([k, label]) => {
        const on = !!u[k];
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(k, !on);
            }}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset transition-colors ${
              on
                ? "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/30"
                : "text-muted-foreground ring-border/50 hover:bg-muted/60 hover:text-foreground"
            }`}
          >
            {on && <Check className="h-3 w-3" />}
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function KeywordChips({ c, max = 3 }: { c: PhotoCandidate; max?: number }) {
  const kws = keywordsOf(c);
  if (kws.length === 0) return <span className="text-muted-foreground/70">—</span>;
  return (
    <div className="flex flex-wrap gap-1" title={kws.join(", ")}>
      {kws.slice(0, max).map((k) => (
        <span key={k} className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {k}
        </span>
      ))}
      {kws.length > max && <span className="px-1 py-0.5 text-[11px] text-muted-foreground">+{kws.length - max}</span>}
    </div>
  );
}

/** Approve / Reject / Retry / Restore, whichever apply to the photo's status. */
export function RowActions({ c, h, labels }: { c: PhotoCandidate; h: PhotoHandlers; labels?: boolean }) {
  const size = labels ? "sm" : "icon";
  const cls = labels ? "h-8 gap-1.5" : "h-8 w-8";
  if (c.status === "PENDING_APPROVAL") {
    return (
      <div className="flex items-center gap-1">
        <Button
          size={size}
          className={`${cls} bg-emerald-600 hover:bg-emerald-500 text-white`}
          disabled={h.busy}
          title="Approve and publish"
          aria-label="Approve and publish"
          onClick={(e) => {
            e.stopPropagation();
            h.approve([c.id]);
          }}
        >
          <Check className="h-4 w-4" />
          {labels && "Approve"}
        </Button>
        <Button
          size={size}
          variant="outline"
          className={`${cls} text-rose-600 dark:text-rose-300`}
          disabled={h.busy}
          title="Reject"
          aria-label="Reject"
          onClick={(e) => {
            e.stopPropagation();
            h.reject(c.id);
          }}
        >
          <X className="h-4 w-4" />
          {labels && "Reject"}
        </Button>
      </div>
    );
  }
  if (c.status === "PARTIAL" || c.status === "FAILED") {
    return (
      <Button
        size={size}
        variant="outline"
        className={cls}
        disabled={h.busy}
        title="Retry"
        aria-label="Retry"
        onClick={(e) => {
          e.stopPropagation();
          h.retry(c.id);
        }}
      >
        <RotateCcw className="h-4 w-4" />
        {labels && "Retry"}
      </Button>
    );
  }
  if (c.status === "REJECTED_AI" || c.status === "REJECTED_TEAM") {
    return (
      <div className="flex items-center gap-1">
        <Button
          size={size}
          variant="outline"
          className={`${cls} text-emerald-700 dark:text-emerald-300`}
          disabled={h.busy}
          title="Approve anyway: you choose the service and city, then it's processed and published"
          aria-label="Approve anyway"
          onClick={(e) => {
            e.stopPropagation();
            h.approveAnyway(c);
          }}
        >
          <ShieldCheck className="h-4 w-4" />
          {labels && "Approve anyway"}
        </Button>
        <Button
          size={size}
          variant="outline"
          className={cls}
          disabled={h.busy}
          title="Restore: reconsidered on the next run"
          aria-label="Restore"
          onClick={(e) => {
            e.stopPropagation();
            h.restore(c.id);
          }}
        >
          <Undo2 className="h-4 w-4" />
          {labels && "Restore"}
        </Button>
      </div>
    );
  }
  return null;
}
