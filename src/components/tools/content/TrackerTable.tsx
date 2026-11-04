"use client";

import { useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { deleteBlogTopic } from "@/actions/blog";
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
import { ExternalLink, ListChecks, Loader2, Trash2 } from "lucide-react";
import { TRACKER_STATUS_LABEL, type TrackerRow, type TrackerStatus } from "@/lib/blog/tracker";
import { Chip, LocalChip, TONE } from "./shared";
import { PlacementIcons } from "./PlacementIcons";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import type { Destination, PlacementPart } from "@/lib/blog/placements";
import { downloadCsv, fileSlug, today } from "./csv";

const TH = "p-2.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
const TD = "p-2.5 align-top";
const STATUS_CLS: Record<TrackerStatus, string> = {
  DRAFT: TONE.AMBER,
  WITH_CLIENT: TONE.SKY,
  CHANGES_REQUESTED: TONE.ROSE,
  APPROVED: TONE.EMERALD,
  FAILED: TONE.ROSE,
  QUEUED: TONE.SKY,
  IDEA_TIER_1: TONE.PRIMARY,
  IDEA_TIER_2: TONE.MUTED,
  PUBLISHED: TONE.EMERALD,
  REJECTED: TONE.MUTED,
};
const fmtDate = (d: Date | null) => (d ? format(new Date(d), "MMM d, yyyy") : "—");
const host = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return url;
  }
};

function LiveLink({ url }: { url: string | null }) {
  if (!url) return <span className="text-muted-foreground">—</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="inline-flex max-w-[220px] items-center gap-1 text-primary underline-offset-2 hover:underline"
    >
      <span className="truncate">{host(url)}</span>
      <ExternalLink className="h-3 w-3 shrink-0" />
    </a>
  );
}

/** Removes a not-yet-written topic, then calls `after` (refetch). Errors go to a toast. */
export async function removeTrackerTopic(topicId: string, after: () => void) {
  const res = await deleteBlogTopic(topicId);
  if (res.ok) toast.success("Topic removed");
  else toast.error(res.error);
  after();
}

/** Trash button that asks for confirmation in a dialog before removing the topic. */
function RemoveButton({ title, onRemove }: { title: string; onRemove: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (busy) return <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-muted-foreground" />;
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title="Remove this topic"
        aria-label="Remove this topic"
        className="ml-auto grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this topic?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{title}&rdquo; will be taken out of the queue and won&apos;t be written. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={async () => {
                setBusy(true);
                await onRemove().finally(() => setBusy(false));
              }}
            >
              Remove topic
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-14 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-500/10 ring-1 ring-inset ring-sky-500/20">
        <ListChecks className="h-5 w-5 text-sky-500 dark:text-sky-400" />
      </span>
      <p className="mt-3 text-[14px] font-semibold">Nothing in the tracker yet</p>
      <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">{text}</p>
    </div>
  );
}

/**
 * Team tracker: the Blogs-tab columns plus placements. Rows with a post open it
 * when `onOpen` is given (placement icons pass which part to focus); topics not
 * written yet get a remove button when `onRemove` is given.
 */
export function TrackerTable({
  rows,
  showClient,
  onOpen,
  onRemove,
  onChanged,
}: {
  rows: TrackerRow[];
  showClient?: boolean;
  onOpen?: (blogPostId: string, focus?: PanelFocus) => void;
  onRemove?: (topicId: string) => Promise<void>;
  /** Refetch after a placement action. */
  onChanged?: () => void;
}) {
  if (rows.length === 0)
    return <Empty text="Approved keywords and the posts written from them show up here, from idea to published." />;
  return (
    <div className="overflow-auto rounded-2xl border border-border/60 max-h-[70vh]">
      <table className="w-full min-w-[1100px] text-[12.5px]">
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            {showClient && <th className={TH}>Client</th>}
            <th className={TH}>Title / Topic</th>
            <th className={TH}>Angle</th>
            <th className={`${TH} text-right`}>SERP</th>
            <th className={`${TH} text-right`}>Rank</th>
            <th className={TH}>Status</th>
            <th className={TH}>Placements</th>
            <th className={TH}>Published</th>
            <th className={`${TH} text-right`}>Words</th>
            <th className={TH}>Notes</th>
            {onRemove && <th className={TH} aria-label="Actions" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const clickable = !!(onOpen && r.blogPostId);
            return (
              <tr
                key={r.key}
                onClick={clickable ? () => onOpen!(r.blogPostId!) : undefined}
                className={`border-t border-border/50 ${clickable ? "cursor-pointer hover:bg-muted/30" : ""}`}
              >
                {showClient && <td className={`${TD} whitespace-nowrap font-medium`}>{r.clientName}</td>}
                <td className={`${TD} max-w-[320px]`}>
                  <p className="font-medium">{r.title}</p>
                  {r.keyword && <p className="text-[11.5px] text-muted-foreground">{r.keyword}</p>}
                  {r.kind === "LOCAL" && (
                    <div className="mt-1">
                      <LocalChip kind={r.kind} area={r.localArea} />
                    </div>
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap`}>{r.angle ?? "—"}</td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{r.serpScore ?? "—"}</td>
                <td className={`${TD} text-right tabular-nums text-muted-foreground`}>{r.currentRank ?? "—"}</td>
                <td className={TD}>
                  <Chip className={STATUS_CLS[r.status]}>{TRACKER_STATUS_LABEL[r.status]}</Chip>
                </td>
                <td className={TD}>
                  {onOpen ? (
                    <PlacementIcons row={r} onOpen={onOpen} onChanged={onChanged ?? (() => {})} />
                  ) : (
                    <LiveLink url={r.liveUrl} />
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap text-muted-foreground`}>{fmtDate(r.publishedAt)}</td>
                <td className={`${TD} text-right tabular-nums text-muted-foreground`}>
                  {r.wordCount != null ? r.wordCount.toLocaleString() : "—"}
                </td>
                <td className={`${TD} max-w-[260px] text-[11.5px] text-muted-foreground`}>{r.notes ?? ""}</td>
                {onRemove && (
                  <td className={`${TD} w-px text-right`}>
                    {r.removableTopicId && <RemoveButton title={r.title} onRemove={() => onRemove(r.removableTopicId!)} />}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const CSV_PLACEMENTS: { label: string; destination: Destination; kind: PlacementPart["kind"] }[] = [
  { label: "Google", destination: "GOOGLE", kind: "post" },
  { label: "YouTube", destination: "YOUTUBE", kind: "short" },
  { label: "Facebook post", destination: "FACEBOOK", kind: "post" },
  { label: "Facebook Reel", destination: "FACEBOOK", kind: "reel" },
  { label: "Instagram post", destination: "INSTAGRAM", kind: "post" },
  { label: "Instagram Reel", destination: "INSTAGRAM", kind: "reel" },
  { label: "LinkedIn", destination: "LINKEDIN", kind: "post" },
  { label: "X", destination: "X", kind: "post" },
  { label: "Pinterest", destination: "PINTEREST", kind: "post" },
];

const liveUrlOf = (r: TrackerRow, destination: Destination, kind: PlacementPart["kind"]) =>
  r.placements.find((p) => p.destination === destination)?.parts.find((x) => x.kind === kind && x.state === "LIVE")?.url ?? "";

/** Tracker → CSV with the Blogs-tab columns (kw-weakness-finder Step 8), plus Client and one live link per placement. */
export function downloadTrackerCsv(rows: TrackerRow[], name: string) {
  downloadCsv(`blog-tracker-${fileSlug(name)}-${today()}.csv`, [
    [
      "Client",
      "Title / Topic",
      "Target Keyword",
      "Content Angle",
      "SERP Score",
      "Current Rank",
      "Status",
      "Live URL",
      "Published Date",
      "Word Count",
      "Notes",
      ...CSV_PLACEMENTS.map((c) => c.label),
    ],
    ...rows.map((r) => [
      r.clientName,
      r.title,
      r.keyword,
      r.angle,
      r.serpScore,
      r.currentRank,
      TRACKER_STATUS_LABEL[r.status],
      r.liveUrl,
      r.publishedAt ? format(new Date(r.publishedAt), "yyyy-MM-dd") : "",
      r.wordCount,
      r.notes,
      ...CSV_PLACEMENTS.map((c) => liveUrlOf(r, c.destination, c.kind)),
    ]),
  ]);
}
