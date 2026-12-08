// One-client Overview cards from getClientActivity: the Google rating with the reviews waiting for
// a reply, Local Services messages nobody has answered, the work done in the period, and a nudge
// to set up a map grid. The reply lists, work done and the nudge are team and agency only (the
// action returns null for CLIENT users).
import Link from "next/link";
import { ArrowRight, MapPinned, MessageSquare, Star } from "lucide-react";
import type { ClientReviews, WorkDone } from "@/lib/project-analytics/activity";
import type { LsaAwaitingRow } from "@/lib/analytics-store/read";
import { fmtNum } from "../number-format";
import { ChartCard } from "../source-primitives";

const DAY_MS = 86_400_000;

/** "Today", "Yesterday", "3 days ago", else a short date. */
export function ago(iso: string, now: number = Date.now()): string {
  const days = Math.floor((now - new Date(iso).getTime()) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} aria-hidden className={`h-3.5 w-3.5 ${i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"}`} />
      ))}
    </span>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <li className="border-t border-[var(--an-line)] py-2 text-[13px]">{children}</li>;
}

export function ReviewsCard({ reviews }: { reviews: ClientReviews }) {
  return (
    <ChartCard title="Google reviews" subtitle="Business Profile rating and replies">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div>
          <p className="flex items-center gap-2">
            <span className="text-[30px] font-bold tabular-nums tracking-tight">{reviews.average.toFixed(1)}</span>
            <Stars n={Math.round(reviews.average)} />
          </p>
          <p className="text-[12.5px] text-muted-foreground">From {fmtNum(reviews.total)} reviews</p>
        </div>
        <div>
          <p className="text-[20px] font-bold tabular-nums">{fmtNum(reviews.inPeriod)}</p>
          <p className="text-[12.5px] text-muted-foreground">
            New this period{reviews.periodAverage != null ? `, ${reviews.periodAverage.toFixed(1)} average` : ""}
          </p>
        </div>
      </div>
      {reviews.awaiting > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-[13px] font-semibold">
            Waiting for a reply <span className="text-muted-foreground">({fmtNum(reviews.awaiting)})</span>
          </p>
          <ul>
            {reviews.awaitingRecent.map((r, i) => (
              <Row key={i}>
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{r.reviewer}</span>
                    <Stars n={r.stars} />
                  </span>
                  <span className="shrink-0 text-[12px] text-muted-foreground">{ago(r.at)}</span>
                </div>
                {r.comment && <p className="mt-0.5 line-clamp-2 text-muted-foreground">{r.comment}</p>}
              </Row>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

export function LsaAwaitingCard({ rows }: { rows: LsaAwaitingRow[] }) {
  return (
    <ChartCard title="Local Services messages" subtitle="Customers waiting for a reply, last 30 days">
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 py-4 text-[13px] text-muted-foreground">
          <MessageSquare className="h-4 w-4" aria-hidden />
          Every message has a reply
        </p>
      ) : (
        <>
          <p className="flex items-baseline gap-2">
            <span className="text-[30px] font-bold tabular-nums tracking-tight">{fmtNum(rows.length)}</span>
            <span className="text-[13px] text-muted-foreground">{rows.length === 1 ? "conversation" : "conversations"} waiting</span>
          </p>
          <ul className="mt-2">
            {rows.slice(0, 5).map((r) => (
              <Row key={r.leadId}>
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate font-medium">{r.name ?? "Customer"}</span>
                  <span className="shrink-0 text-[12px] text-muted-foreground">{ago(r.at)}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-muted-foreground">{r.message}</p>
              </Row>
            ))}
          </ul>
        </>
      )}
    </ChartCard>
  );
}

export function WorkDoneCard({ work }: { work: WorkDone }) {
  const counts = [
    { label: "Tasks finished", n: work.taskCount },
    { label: "Blog posts published", n: work.blogPosts.length },
    { label: "Photos published", n: work.photosPublished },
    { label: "SEO fixes", n: work.seoFixesDone },
    { label: "Review replies", n: work.reviewReplies },
  ];
  const latest = [
    ...work.tasks.map((t) => ({ key: `t:${t.id}`, title: t.title, note: t.board, at: t.at })),
    ...work.blogPosts.map((p, i) => ({ key: `p:${i}`, title: p.title, note: "Blog post", at: p.at })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);
  return (
    <ChartCard title="Work done" subtitle="Finished in this period">
      <div className="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-5">
        {counts.map((c) => (
          <div key={c.label} className="rounded-xl bg-[var(--an-sunk)] px-3 py-2.5">
            <p className="text-[20px] font-bold tabular-nums">{fmtNum(c.n)}</p>
            <p className="text-[12.5px] text-muted-foreground">{c.label}</p>
          </div>
        ))}
      </div>
      {latest.length > 0 && (
        <ul className="mt-3">
          {latest.map((x) => (
            <Row key={x.key}>
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate">{x.title}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {x.note} · {ago(x.at)}
                </span>
              </div>
            </Row>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

export function MapGridSetupCard({ href }: { href: string }) {
  return (
    <div className="an-card flex flex-wrap items-center justify-between gap-3 px-[18px] py-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--an-sunk)]">
          <MapPinned className="h-4.5 w-4.5 text-[var(--an-series)]" aria-hidden />
        </span>
        <div>
          <p className="text-[15px] font-semibold">Map Tracker</p>
          <p className="text-[13px] text-muted-foreground">See where this business ranks on Google Maps across its area. Set up a map grid to start.</p>
        </div>
      </div>
      <Link href={href} className="an-press inline-flex items-center gap-1.5 rounded-full border border-[var(--an-line)] px-3.5 py-1.5 text-[13px] font-medium hover:bg-[var(--an-sunk)]">
        Set up a map grid
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  );
}
