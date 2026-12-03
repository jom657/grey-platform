"use client";

import { CheckCircle2, ExternalLink, MessageSquareReply, RotateCw, Star } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { ProjectActivity } from "@/actions/project-analytics-summary";
import type { ChannelCost, RecentLead } from "@/lib/analytics-store/read";
import type { ReviewSummary, WorkDone } from "@/lib/project-analytics/activity";
import { costPerLead, shortDate } from "./summary-format";

export type ActivityState = {
  data: ProjectActivity | undefined;
  error: boolean;
  retry: () => void;
};

/** Work done + leads side by side, reviews below. Rendered inside the Summary. */
export function ActivityCards({ state, days }: { state: ActivityState; days: number }) {
  if (state.error) {
    return (
      <Card className="!py-0">
        <div className="flex items-center justify-between gap-3 px-5 py-5 text-[13px] text-muted-foreground">
          <span>Work, leads and reviews couldn&apos;t be loaded.</span>
          <button
            type="button"
            onClick={state.retry}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 font-medium text-foreground hover:bg-muted/60"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
            Try again
          </button>
        </div>
      </Card>
    );
  }
  if (!state.data) {
    return (
      <div className="grid gap-5 lg:grid-cols-2" aria-busy="true" aria-label="Loading work and leads">
        <div className="h-[260px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />
        <div className="h-[260px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />
      </div>
    );
  }

  const { work, leads, costs, reviews } = state.data;
  const period = `the last ${days} days`;
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        <WorkCard work={work} period={period} />
        {leads && <LeadsCard leads={leads} costs={costs} period={period} />}
      </div>
      {reviews && <ReviewsCard reviews={reviews} period={period} />}
    </>
  );
}

function CardHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="border-b border-border/60 px-5 py-4">
      <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
      <p className="mt-0.5 text-[13px] text-muted-foreground">{sub}</p>
    </div>
  );
}

// ── Work done ─────────────────────────────────────────────────────────────────

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function WorkCard({ work, period }: { work: WorkDone; period: string }) {
  const stats = [
    work.taskCount > 0 && plural(work.taskCount, "task") + " finished",
    work.blogPosts.length > 0 && plural(work.blogPosts.length, "blog post") + " published",
    work.photosPublished > 0 && plural(work.photosPublished, "photo") + " posted",
    work.seoFixesDone > 0 && plural(work.seoFixesDone, "SEO fix", "SEO fixes") + " applied",
    work.reviewReplies > 0 && plural(work.reviewReplies, "review reply", "review replies") + " posted",
  ].filter((s): s is string => !!s);

  return (
    <Card className="!gap-0 !py-0">
      <CardHead title="Work done" sub={`What the team finished in ${period}.`} />
      {stats.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-muted-foreground">
          Nothing was marked done in this period.
        </p>
      ) : (
        <div className="px-5 py-4">
          <ul className="flex flex-wrap gap-1.5">
            {stats.map((s) => (
              <li
                key={s}
                className="rounded-full bg-emerald-500/12 px-2.5 py-1 text-[12px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300"
              >
                {s}
              </li>
            ))}
          </ul>

          {work.blogPosts.length > 0 && (
            <ul className="mt-4 space-y-1.5">
              {work.blogPosts.map((p) => (
                <li key={p.title} className="flex items-baseline gap-2.5 text-[13px]">
                  <span className="w-12 shrink-0 text-[12px] text-muted-foreground tabular-nums">
                    {shortDate(p.at.slice(0, 10))}
                  </span>
                  {p.url ? (
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate font-medium hover:underline"
                      title={p.title}
                    >
                      {p.title}
                      <ExternalLink className="ml-1 inline h-3 w-3 text-muted-foreground" aria-hidden />
                    </a>
                  ) : (
                    <span className="min-w-0 truncate font-medium">{p.title}</span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {work.tasks.length > 0 && (
            <ul className="mt-4 space-y-1.5">
              {work.tasks.map((t) => (
                <li key={t.id} className="flex items-baseline gap-2.5 text-[13px]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-emerald-500" aria-hidden />
                  <span className="min-w-0 flex-1 truncate" title={t.title}>
                    {t.title}
                  </span>
                  <span className="hidden max-w-[9rem] shrink-0 truncate text-[12px] text-muted-foreground sm:inline">
                    {t.board}
                  </span>
                </li>
              ))}
              {work.taskCount > work.tasks.length && (
                <li className="pl-6 text-[12px] text-muted-foreground">
                  and {plural(work.taskCount - work.tasks.length, "more task")}
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

// ── Leads + cost per lead ────────────────────────────────────────────────────

const SOURCE_LABEL: Record<RecentLead["source"], string> = { form: "Form", lsa: "LSA", call: "Call" };
const SOURCE_CHIP: Record<RecentLead["source"], string> = {
  form: "bg-violet-500/12 text-violet-700 ring-violet-500/25 dark:text-violet-300",
  lsa: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
  call: "bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300",
};

const money = (n: number) =>
  `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: n < 100 ? 2 : 0 }).format(n)}`;

function LeadsCard({ leads, costs, period }: { leads: RecentLead[]; costs: ChannelCost[]; period: string }) {
  return (
    <Card className="!gap-0 !py-0">
      <CardHead title="Latest leads" sub={`Forms, Local Services leads and incoming calls in ${period}.`} />
      {leads.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-muted-foreground">No leads in this period.</p>
      ) : (
        <ul className="px-5 py-3">
          {leads.map((l, i) => (
            <li key={i} className="flex items-baseline gap-2.5 py-1 text-[13px]">
              <span className="w-12 shrink-0 text-[12px] text-muted-foreground tabular-nums">
                {shortDate(l.at.slice(0, 10))}
              </span>
              <span
                className={cn(
                  "w-11 shrink-0 rounded px-1.5 py-px text-center text-[11px] font-medium ring-1 ring-inset",
                  SOURCE_CHIP[l.source]
                )}
              >
                {SOURCE_LABEL[l.source]}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {l.name ?? (l.source === "call" ? "Caller" : "Lead")}
                {l.detail && <span className="ml-2 text-muted-foreground">{l.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}

      {costs.length > 0 && (
        <div className="border-t border-border/60 px-5 py-4">
          <h4 className="text-[13.5px] font-semibold">Cost per lead</h4>
          <ul className="mt-2 space-y-2">
            {costs.map((c) => (
              <CostRow key={c.channel} c={c} />
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function CostRow({ c }: { c: ChannelCost }) {
  const label = c.channel === "facebook" ? "Facebook Ads" : "Google Ads";
  const unit = c.channel === "facebook" ? "lead" : "conversion";
  const now = costPerLead(c.spend, c.leads);
  const before = costPerLead(c.priorSpend, c.priorLeads);
  // Lower cost per lead is better; ignore moves under 5%.
  const tone =
    now == null || before == null || Math.abs(now - before) / before < 0.05
      ? "text-muted-foreground"
      : now < before
        ? "text-emerald-600 dark:text-emerald-400"
        : "text-rose-600 dark:text-rose-400";

  return (
    <li className="text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums">
          {now == null ? (
            <span className="text-muted-foreground">No {unit}s yet</span>
          ) : (
            <>
              <span className="font-semibold">{money(now)}</span>
              <span className="text-muted-foreground"> per {unit}</span>
            </>
          )}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-3 text-[12px] text-muted-foreground tabular-nums">
        <span>
          {plural(Math.round(c.leads), unit)} from {money(c.spend)}
        </span>
        {before != null && <span className={tone}>was {money(before)}</span>}
      </div>
    </li>
  );
}

// ── Reviews ───────────────────────────────────────────────────────────────────

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          aria-hidden
          className={cn("h-3.5 w-3.5", i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")}
        />
      ))}
    </span>
  );
}

function ReviewsCard({ reviews, period }: { reviews: ReviewSummary; period: string }) {
  const r = reviews;
  return (
    <Card className="!gap-0 !py-0">
      <CardHead title="Google reviews" sub={`New reviews on the Business Profile in ${period}.`} />
      <div className="grid gap-5 px-5 py-4 md:grid-cols-[13rem_minmax(0,1fr)]">
        <dl className="grid grid-cols-3 gap-3 md:grid-cols-1">
          <div>
            <dt className="text-[12px] text-muted-foreground">New reviews</dt>
            <dd className="text-[22px] font-semibold leading-tight tabular-nums">{r.count}</dd>
            <dd className="text-[12px] text-muted-foreground tabular-nums">was {r.priorCount}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted-foreground">Average rating</dt>
            <dd className="text-[22px] font-semibold leading-tight tabular-nums">
              {r.average == null ? "—" : r.average.toFixed(1)}
            </dd>
            <dd className="text-[12px] text-muted-foreground tabular-nums">
              {r.priorAverage == null ? "no reviews before" : `was ${r.priorAverage.toFixed(1)}`}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted-foreground">Replied to</dt>
            <dd className="text-[22px] font-semibold leading-tight tabular-nums">
              {r.count === 0 ? "—" : `${r.replied} of ${r.count}`}
            </dd>
          </div>
        </dl>

        {r.recent.length === 0 ? (
          <p className="self-center text-[13px] text-muted-foreground">No new reviews in this period.</p>
        ) : (
          <ul className="space-y-3">
            {r.recent.map((rv, i) => (
              <li key={i} className="text-[13px]">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Stars n={rv.stars} />
                  <span className="font-medium">{rv.reviewer}</span>
                  <span className="text-[12px] text-muted-foreground">{shortDate(rv.at.slice(0, 10))}</span>
                  {rv.replied && (
                    <span className="inline-flex items-center gap-1 text-[12px] text-emerald-600 dark:text-emerald-400">
                      <MessageSquareReply className="h-3 w-3" aria-hidden />
                      Replied
                    </span>
                  )}
                </div>
                {rv.comment && <p className="mt-1 line-clamp-3 text-muted-foreground">{rv.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
