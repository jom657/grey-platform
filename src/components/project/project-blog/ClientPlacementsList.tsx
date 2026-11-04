"use client";

import { useTransition } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { FileText } from "lucide-react";
import type { ClientTrackerRow } from "@/lib/blog/tracker";
import { clientDecideBlogPost } from "@/actions/blog-client";
import { ClientPlacementIcons } from "@/components/tools/content/PlacementIcons";
import { LocalChip } from "@/components/tools/content/shared";

type Counts = { thisMonth: number; thisMonthPosts: number; allTime: number };

function Tile({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="analytics-subcard rounded-xl border border-border/60 bg-card px-4 py-3">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-[24px] font-bold tabular-nums leading-none tracking-tight">{value}</span>
        {sub && <span className="text-[12.5px] text-muted-foreground">{sub}</span>}
      </p>
    </div>
  );
}

/**
 * Client view of their content: live placement counts and one row per post with
 * where it went. Icons open the live post; a shared draft's icons offer
 * Review / Approve / Request changes, which act on the draft card above.
 */
export function ClientPlacementsList({
  projectId,
  rows,
  counts,
  onReview,
  onRequestChanges,
  onChanged,
}: {
  projectId: string;
  rows: ClientTrackerRow[];
  counts: Counts;
  onReview: (blogPostId: string) => void;
  onRequestChanges: (blogPostId: string) => void;
  onChanged: () => void;
}) {
  const [, start] = useTransition();
  const approve = (blogPostId: string) =>
    start(async () => {
      const r = await clientDecideBlogPost(projectId, blogPostId, "APPROVE");
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Approved");
      onChanged();
    });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <Tile
          label="This month"
          value={counts.thisMonth}
          sub={`${counts.thisMonth === 1 ? "place" : "places"}, ${counts.thisMonthPosts} ${counts.thisMonthPosts === 1 ? "post" : "posts"}`}
        />
        <Tile label="All time" value={counts.allTime} sub={counts.allTime === 1 ? "place" : "places"} />
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-12 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-sky-500/10 ring-1 ring-inset ring-sky-500/20">
            <FileText className="h-5 w-5 text-sky-600 dark:text-sky-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">Your content will show up here</p>
          <p className="mx-auto mt-1 max-w-sm text-[12.5px] text-muted-foreground">
            Each article we write for you, and every place it&apos;s posted, from your website to Google and social.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
              <span className="w-16 shrink-0 text-[12px] tabular-nums text-muted-foreground">
                {r.publishedAt ? format(new Date(r.publishedAt), "MMM d") : r.status === "Planned" ? "Planned" : "In progress"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium leading-snug">{r.title}</p>
                {r.kind === "LOCAL" && (
                  <div className="mt-1">
                    <LocalChip kind={r.kind} area={r.localArea} />
                  </div>
                )}
              </div>
              {r.placements.length > 0 ? (
                <ClientPlacementIcons
                  placements={r.placements}
                  inClientReview={r.inClientReview}
                  onReview={() => r.blogPostId && onReview(r.blogPostId)}
                  onApprove={() => r.blogPostId && approve(r.blogPostId)}
                  onRequestChanges={() => r.blogPostId && onRequestChanges(r.blogPostId)}
                />
              ) : (
                <span className="text-[12px] text-muted-foreground">Not live yet</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
