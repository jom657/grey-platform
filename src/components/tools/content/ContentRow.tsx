"use client";

import { useTransition } from "react";
import { format } from "date-fns";
import { Clapperboard, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isWorkingLine, type ContentAction, type ContentRowView } from "@/lib/blog/content-row";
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
}: {
  row: ContentRowView;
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

      <div onClick={(e) => e.stopPropagation()} className="flex flex-wrap items-center gap-2 sm:justify-end sm:justify-self-end">
        {t && <PlacementIcons row={t} onOpen={onOpen} onChanged={onChanged} showNotMade={details && !row.canMakeVideo} />}
        {row.canMakeVideo && t?.blogPostId && (
          <Button
            size="sm"
            variant="ghost"
            disabled={makingVideo}
            onClick={() => startMakingVideo(() => onMakeVideo(row, t.blogPostId!))}
            className="h-8 gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground"
          >
            {makingVideo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clapperboard className="h-3.5 w-3.5" />}
            Make video
          </Button>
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
