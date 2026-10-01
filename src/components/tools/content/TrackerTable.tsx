"use client";

import { format } from "date-fns";
import { ExternalLink, ListChecks } from "lucide-react";
import { TRACKER_STATUS_LABEL, type TrackerRow, type TrackerStatus, type ClientTrackerRow } from "@/lib/blog/tracker";
import { Chip, TONE } from "./shared";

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
const CLIENT_CLS: Record<ClientTrackerRow["status"], string> = {
  Planned: TONE.MUTED,
  "In progress": TONE.SKY,
  "Needs your approval": TONE.AMBER,
  "Changes requested": TONE.ROSE,
  Approved: TONE.EMERALD,
  Published: TONE.EMERALD,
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

/** Team tracker: the Blogs-tab columns. Rows with a post open it when `onOpen` is given. */
export function TrackerTable({
  rows,
  showClient,
  onOpen,
}: {
  rows: TrackerRow[];
  showClient?: boolean;
  onOpen?: (blogPostId: string) => void;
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
            <th className={TH}>Live URL</th>
            <th className={TH}>Published</th>
            <th className={`${TH} text-right`}>Words</th>
            <th className={TH}>Notes</th>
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
                </td>
                <td className={`${TD} whitespace-nowrap`}>{r.angle ?? "—"}</td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{r.serpScore ?? "—"}</td>
                <td className={`${TD} text-right tabular-nums text-muted-foreground`}>{r.currentRank ?? "—"}</td>
                <td className={TD}>
                  <Chip className={STATUS_CLS[r.status]}>{TRACKER_STATUS_LABEL[r.status]}</Chip>
                </td>
                <td className={TD}>
                  <LiveLink url={r.liveUrl} />
                </td>
                <td className={`${TD} whitespace-nowrap text-muted-foreground`}>{fmtDate(r.publishedAt)}</td>
                <td className={`${TD} text-right tabular-nums text-muted-foreground`}>
                  {r.wordCount != null ? r.wordCount.toLocaleString() : "—"}
                </td>
                <td className={`${TD} max-w-[260px] text-[11.5px] text-muted-foreground`}>{r.notes ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** CLIENT users: planned, in review and published posts only. */
export function ClientTrackerTable({ rows }: { rows: ClientTrackerRow[] }) {
  if (rows.length === 0) return <Empty text="Your upcoming and published blog posts will show up here." />;
  return (
    <div className="overflow-auto rounded-2xl border border-border/60">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="bg-card">
          <tr>
            <th className={TH}>Blog post</th>
            <th className={TH}>Status</th>
            <th className={TH}>Published</th>
            <th className={TH}>Link</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-border/50">
              <td className={`${TD} font-medium`}>{r.title}</td>
              <td className={TD}>
                <Chip className={CLIENT_CLS[r.status]}>{r.status}</Chip>
              </td>
              <td className={`${TD} whitespace-nowrap text-muted-foreground`}>{fmtDate(r.publishedAt)}</td>
              <td className={TD}>
                <LiveLink url={r.liveUrl} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
