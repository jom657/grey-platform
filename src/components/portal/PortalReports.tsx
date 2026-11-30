import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, ExternalLink, Star } from "lucide-react";
import type { PortalReport, ReportMetric } from "@/lib/portal/reports";

const nf = new Intl.NumberFormat("en-US");

function fmt(m: ReportMetric, v: number | null): string {
  if (v == null) return "—";
  if (m.key === "spend") return `$${nf.format(Math.round(v))}`;
  if (m.key === "position") return v.toFixed(1);
  return nf.format(Math.round(v));
}

function Delta({ m }: { m: ReportMetric }) {
  let better: boolean | null = null;
  let text = "";
  if (m.key === "position" && m.current != null && m.prior != null && m.prior > 0) {
    const diff = m.current - m.prior;
    if (Math.abs(diff) >= 0.05) {
      better = diff < 0;
      text = `${diff > 0 ? "+" : ""}${diff.toFixed(1)}`;
    }
  } else if (m.deltaPct != null && m.deltaPct !== 0) {
    better = m.deltaPct > 0;
    text = `${m.deltaPct > 0 ? "+" : ""}${m.deltaPct}%`;
  }
  if (better === null) return <span className="text-xs text-muted-foreground">No change</span>;
  const Icon = (m.key === "position" ? !better : better) ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${better ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
      <Icon className="h-3.5 w-3.5" />
      {text}
    </span>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card px-4 py-3">
      <p className="text-2xl font-bold tabular-nums text-foreground">{nf.format(value)}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

export function PortalReports({ report, clientId }: { report: PortalReport; clientId: string }) {
  const { work, reviews, performance, highlights } = report;
  const periodLabel = report.period === "week" ? "Last 7 days" : "Last 30 days";

  return (
    <div className="mt-4 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {periodLabel} · {report.range.start} to {report.range.end}
        </p>
        <div className="inline-flex rounded-lg bg-muted p-0.5 text-sm">
          {(["week", "month"] as const).map((p) => (
            <Link
              key={p}
              href={`/portal/clients/${clientId}?period=${p}`}
              scroll={false}
              className={`rounded-md px-3 py-1 ${report.period === p ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              {p === "week" ? "Week" : "Month"}
            </Link>
          ))}
        </div>
      </div>

      <div>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Work delivered</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Tile label="Tasks completed" value={work.taskCount} />
          <Tile label="Blog posts published" value={work.blogPosts.length} />
          <Tile label="Google posts published" value={work.gbpPosts} />
          <Tile label="Review replies" value={work.reviewReplies} />
          <Tile label="Photos published" value={work.photosPublished} />
          <Tile label="SEO fixes" value={work.seoFixesDone} />
        </div>
        {(work.tasks.length > 0 || work.blogPosts.length > 0) && (
          <ul className="mt-3 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card text-sm">
            {work.blogPosts.map((b, i) => (
              <li key={`b${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="truncate text-foreground">Blog post: {b.title}</span>
                {b.url && (
                  <a href={b.url} target="_blank" rel="noreferrer noopener" className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline">
                    View <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </li>
            ))}
            {work.tasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="truncate text-foreground">{t.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{t.at.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {reviews && (
        <div>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Google reviews</h3>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-border/60 bg-card px-5 py-4 text-sm">
            <span className="text-foreground">
              <span className="font-semibold tabular-nums">{reviews.count}</span> new (before: {reviews.priorCount})
            </span>
            {reviews.average != null && (
              <span className="inline-flex items-center gap-1 text-foreground">
                <Star className="h-4 w-4 text-amber-500" />
                <span className="font-semibold tabular-nums">{reviews.average.toFixed(1)}</span> average
              </span>
            )}
            <span className="text-foreground">
              <span className="font-semibold tabular-nums">{reviews.replied}</span> replied
            </span>
          </div>
        </div>
      )}

      <div>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Performance</h3>
        {performance.state === "ready" ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {performance.metrics.map((m) => (
                <div key={m.key} className="rounded-xl border border-border/60 bg-card px-4 py-3">
                  <p className="text-2xl font-bold tabular-nums text-foreground">{fmt(m, m.current)}</p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">{m.label}</p>
                    <Delta m={m} />
                  </div>
                </div>
              ))}
            </div>
            {performance.dataThrough && <p className="mt-2 text-xs text-muted-foreground">Search data through {performance.dataThrough}.</p>}
          </>
        ) : (
          <p className="rounded-2xl border border-border/60 bg-card px-5 py-6 text-center text-sm text-muted-foreground">
            Performance tracking isn&apos;t connected for this client yet.
          </p>
        )}
      </div>

      <div>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Monthly highlights</h3>
        {highlights.length > 0 ? (
          <div className="flex flex-col gap-3">
            {highlights.map((h) => (
              <div key={h.month} className="rounded-2xl border border-border/60 bg-card p-5">
                <p className="font-semibold text-foreground">
                  {new Date(`${h.month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}
                </p>
                <div className="mt-3 flex flex-col gap-3">
                  {h.sections.map((s) => (
                    <div key={s.key}>
                      <p className="text-xs font-medium text-muted-foreground">{s.label}</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-foreground">{s.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-border/60 bg-card px-5 py-6 text-center text-sm text-muted-foreground">
            No monthly highlights yet.
          </p>
        )}
      </div>
    </div>
  );
}
