"use client";

import { useTransition } from "react";
import { format } from "date-fns";
import { ArrowUp, Check, Clapperboard, Clock, Loader2, Plus, X } from "lucide-react";
import type { Destination } from "@/lib/blog/placements";
import { Button } from "@/components/ui/button";
import { isWorkingLine, type ContentAction, type ContentRowView, type VideoBadge, type VideoRowFields } from "@/lib/blog/content-row";
import { TRACKER_STATUS_LABEL, type TrackerRow } from "@/lib/blog/tracker";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import { LocalChip } from "./shared";
import { PlacementIcons } from "./PlacementIcons";
import { RemoveTopicButton } from "./RemoveTopicButton";

const TONE_TEXT: Record<ContentRowView["tone"], string> = {
  default: "text-muted-foreground",
  warning: "text-amber-700 dark:text-amber-300",
  danger: "text-rose-700 dark:text-rose-300",
  success: "text-emerald-700 dark:text-emerald-300",
};

function Facts({ t }: { t: TrackerRow }) {
  const facts: [string, string | number | null][] = [
    ["Status", TRACKER_STATUS_LABEL[t.status]],
    ["Keyword", t.keyword],
    ["Angle", t.angle],
    ["SERP", t.serpScore],
    ["Rank", t.currentRank],
    ["Published", t.publishedAt ? format(new Date(t.publishedAt), "MMM d, yyyy") : null],
    ["Words", t.wordCount != null ? t.wordCount.toLocaleString() : null],
    ["Notes", t.notes],
  ];
  return (
    <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11.5px]">
      {facts
        .filter(([, v]) => v != null && v !== "")
        .map(([k, v]) => (
          <div key={k} className="flex min-w-0 gap-1.5">
            <dt className="shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words tabular-nums">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

const VIDEO_TONE: Record<VideoBadge, string> = {
  MAKING: "text-muted-foreground ring-1 ring-inset ring-border",
  REVIEW: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/35",
  READY: "bg-primary/12 text-primary ring-1 ring-inset ring-primary/35",
  WAITING: "text-muted-foreground ring-1 ring-inset ring-border",
  POSTING: "bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-1 ring-inset ring-sky-500/35",
  POSTED: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/35",
  FAILED: "bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-1 ring-inset ring-rose-500/40",
  IDLE: "text-muted-foreground border border-dashed border-border",
};

/** Corner badge, so the state reads without color too (same size as the placement icons'). */
function VideoBadgeDot({ badge }: { badge: VideoBadge }) {
  const dot = "absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full text-[9px] font-bold leading-none ring-2 ring-background";
  const g = "h-2.5 w-2.5";
  switch (badge) {
    case "MAKING":
      return <span aria-hidden className={`${dot} bg-muted text-muted-foreground`}><Loader2 className={`${g} animate-spin`} strokeWidth={3} /></span>;
    case "REVIEW":
      return <span aria-hidden className={`${dot} bg-amber-500 text-white`}>!</span>;
    case "READY":
      return <span aria-hidden className={`${dot} bg-primary text-primary-foreground`}><ArrowUp className={g} strokeWidth={3} /></span>;
    case "WAITING":
      return <span aria-hidden className={`${dot} bg-muted text-muted-foreground`}><Clock className={g} strokeWidth={3} /></span>;
    case "POSTING":
      return <span aria-hidden className={`${dot} bg-sky-500`}><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /></span>;
    case "POSTED":
      return <span aria-hidden className={`${dot} bg-emerald-500 text-white`}><Check className={g} strokeWidth={3} /></span>;
    case "FAILED":
      return <span aria-hidden className={`${dot} bg-rose-500 text-white`}><X className={g} strokeWidth={3} /></span>;
    default:
      return null;
  }
}

/** The post's video at a glance; opens the Post video dialog. */
function VideoIcon({ video, onClick }: { video: VideoRowFields; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Video: ${video.hover}`}
      title={`Video: ${video.hover}`}
      className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-full transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${VIDEO_TONE[video.badge]}`}
    >
      <Clapperboard className="h-3.5 w-3.5" />
      <VideoBadgeDot badge={video.badge} />
    </button>
  );
}

/** A post with no video yet: one click starts the Q&A video (same as the panel's Make video). */
function MakeVideoIcon({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      aria-label="Make video"
      title="Make video"
      className="relative grid h-7 w-7 shrink-0 place-items-center rounded-full border border-dashed border-border text-muted-foreground transition-[transform,color,border-color] hover:scale-105 hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clapperboard className="h-3.5 w-3.5" />}
      {!busy && (
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-muted-foreground/70 text-white ring-2 ring-background">
          <Plus className="h-2.5 w-2.5" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

/** One post or idea: where it stands in plain words, and one button for its next step. */
export function ContentRow({
  row,
  showClient,
  details,
  starting,
  onAction,
  onOpen,
  onChanged,
  onDismiss,
  onMakeVideo,
  slots,
}: {
  row: ContentRowView;
  /** The icon rail's columns, the same for every row in view (`iconSlots`). */
  slots: { destinations: Destination[]; video: boolean };
  showClient: boolean;
  details: boolean;
  /** This row's button was just clicked and the server hasn't answered yet. */
  starting: boolean;
  onAction: (row: ContentRowView, action: ContentAction) => void;
  onOpen: (blogPostId: string, focus?: PanelFocus) => void;
  onChanged: () => void;
  onDismiss: (runId: string) => void;
  onMakeVideo: (row: ContentRowView, blogPostId: string) => Promise<void>;
}) {
  const [makingVideo, startMakingVideo] = useTransition();
  const t = row.tracker;
  const panelId = t?.blogPostId ?? (row.action?.kind === "PANEL" ? row.action.blogPostId : null);
  return (
    <li
      onClick={panelId ? () => onOpen(panelId) : undefined}
      className={`grid grid-cols-1 items-center gap-x-4 gap-y-2.5 border-t border-border/50 px-4 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto_11rem] ${
        panelId ? "cursor-pointer hover:bg-muted/30" : ""
      }`}
    >
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold leading-snug">{row.title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-snug">
          {showClient && <span className="text-muted-foreground">{row.clientName}</span>}
          {showClient && <span aria-hidden="true" className="h-1 w-1 rounded-full bg-border" />}
          {isWorkingLine(row.statusLine) && <Loader2 className="h-3 w-3 animate-spin text-primary" aria-hidden="true" />}
          <span className={TONE_TEXT[row.tone]}>{row.statusLine}</span>
          {t?.kind === "LOCAL" && <LocalChip kind={t.kind} area={t.localArea} />}
        </p>
        {details && t && <Facts t={t} />}
      </div>

      {/* The icon rail: the same slots on every row in view, so icons line up as columns. */}
      <div onClick={(e) => e.stopPropagation()} className="flex items-center gap-1.5 sm:justify-self-end">
        {t ? (
          <PlacementIcons row={t} onOpen={onOpen} onChanged={onChanged} slots={slots.destinations} />
        ) : (
          slots.destinations.map((d) => <span key={d} aria-hidden className="h-7 w-7 shrink-0" />)
        )}
        {slots.video && (
          <>
            {slots.destinations.length > 0 && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />}
            {row.video && t?.blogPostId ? (
              <VideoIcon video={row.video} onClick={() => onAction(row, { kind: "VIDEO", blogPostId: t.blogPostId! })} />
            ) : row.canMakeVideo && t?.blogPostId ? (
              <MakeVideoIcon busy={makingVideo} onClick={() => startMakingVideo(() => onMakeVideo(row, t.blogPostId!))} />
            ) : (
              <span aria-hidden className="h-7 w-7 shrink-0" />
            )}
          </>
        )}
      </div>

      <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-end gap-1">
        {row.dismissRunId && (
          <button
            type="button"
            onClick={() => onDismiss(row.dismissRunId!)}
            title="Dismiss"
            aria-label="Dismiss"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {row.removableTopicId && <RemoveTopicButton topicId={row.removableTopicId} title={row.title} onRemoved={onChanged} />}
        {row.label && row.action && (
          <Button
            size="sm"
            variant={row.primary ? "default" : "outline"}
            disabled={starting}
            onClick={() => onAction(row, row.action!)}
            className="h-8 w-full gap-1.5 sm:w-36"
          >
            {starting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {row.label}
          </Button>
        )}
      </div>
    </li>
  );
}
