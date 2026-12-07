"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, BarChart3, ExternalLink, RotateCw } from "lucide-react";
import { AnimatedNumber } from "@/components/analytics/AnimatedNumber";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  getProjectActivity,
  getProjectAnalyticsSummary,
  getProjectSearchAndProfile,
  type ProjectActivity,
  type ProjectAnalyticsSummary,
  type ProjectSearchAndProfile,
  type SummaryMetric,
  type SummaryPeriod,
} from "@/actions/project-analytics-summary";
import { MapRankingsCard } from "./MapRankingsCard";
import { ActivityCards, type ActivityState } from "./ActivityCards";
import { HighlightsSection } from "./HighlightsSection";
import type { TrendMetric } from "@/lib/analytics-store/read";
import type { NarrativeTone } from "@/lib/analytics/analysis-types";
import {
  METRIC_META,
  bucketLastDay,
  describeChange,
  formatValue,
  shortDate,
  shortRange,
  verdictFor,
  type Tone,
} from "./summary-format";

type Ready = Extract<ProjectAnalyticsSummary, { state: "ready" }>;
type SpState = { data: ProjectSearchAndProfile | undefined; error: boolean; retry: () => void };

const TONE_TEXT: Record<Tone, string> = {
  good: "text-emerald-600 dark:text-emerald-400",
  bad: "text-rose-600 dark:text-rose-400",
  warn: "text-amber-600 dark:text-amber-400",
  flat: "text-muted-foreground",
};
const TONE_BG: Record<Tone, string> = {
  good: "bg-emerald-500",
  bad: "bg-rose-500",
  warn: "bg-amber-500",
  flat: "bg-muted-foreground/60",
};
const NARRATIVE_TONE: Record<NarrativeTone, Tone> = {
  positive: "good",
  negative: "bad",
  neutral: "flat",
};

/**
 * Project → Analytics: how the client did this week (or month) against the
 * period before, for the team and the client. The full breakdown opens
 * /analytics in a new tab.
 */
export function ProjectAnalyticsSummaryTab({
  projectId,
  settingsHref,
  isClientUser,
}: {
  projectId: string;
  settingsHref: string | null;
  isClientUser: boolean;
}) {
  const [period, setPeriod] = useState<SummaryPeriod>("week");
  const [cache, setCache] = useState<Partial<Record<SummaryPeriod, ProjectAnalyticsSummary>>>({});
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const data = cache[period];

  const connectedKeys = new Set(data?.state === "ready" ? data.metrics.map((m) => m.key) : []);

  useEffect(() => {
    if (cache[period]) return;
    let cancelled = false;
    setError(null);
    getProjectAnalyticsSummary(projectId, period)
      .then((res) => {
        if (!cancelled) setCache((c) => ({ ...c, [period]: res }));
      })
      .catch(() => {
        if (!cancelled) setError("Analytics couldn't be loaded.");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, period, attempt]);

  // Search Console + GBP detail for the highlights card. Slow (Search Console
  // keyword reports), so it loads after the summary and only when one of the
  // two is linked.
  const [spCache, setSpCache] = useState<Partial<Record<SummaryPeriod, ProjectSearchAndProfile>>>({});
  const [spError, setSpError] = useState<Partial<Record<SummaryPeriod, boolean>>>({});
  const [spAttempt, setSpAttempt] = useState(0);
  const wantsSp =
    data?.state === "ready" && (connectedKeys.has("gscClicks") || connectedKeys.has("profileActions"));

  useEffect(() => {
    if (!wantsSp || spCache[period] || spError[period]) return;
    let cancelled = false;
    getProjectSearchAndProfile(projectId, period)
      .then((res) => {
        if (!cancelled) setSpCache((c) => ({ ...c, [period]: res }));
      })
      .catch(() => {
        if (!cancelled) setSpError((e) => ({ ...e, [period]: true }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, period, wantsSp, spAttempt]);

  const sp: SpState = {
    data: spCache[period],
    error: !!spError[period],
    retry: () => {
      setSpError((e) => ({ ...e, [period]: false }));
      setSpAttempt((a) => a + 1);
    },
  };

  // Work done, latest leads + cost per lead, reviews. Fast; loads with the summary.
  const [acCache, setAcCache] = useState<Partial<Record<SummaryPeriod, ProjectActivity>>>({});
  const [acError, setAcError] = useState<Partial<Record<SummaryPeriod, boolean>>>({});
  const [acAttempt, setAcAttempt] = useState(0);
  const wantsAc = data?.state === "ready";

  useEffect(() => {
    if (!wantsAc || acCache[period] || acError[period]) return;
    let cancelled = false;
    getProjectActivity(projectId, period)
      .then((res) => {
        if (!cancelled) setAcCache((c) => ({ ...c, [period]: res }));
      })
      .catch(() => {
        if (!cancelled) setAcError((e) => ({ ...e, [period]: true }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, period, wantsAc, acAttempt]);

  const activity: ActivityState = {
    data: acCache[period],
    error: !!acError[period],
    retry: () => {
      setAcError((e) => ({ ...e, [period]: false }));
      setAcAttempt((a) => a + 1);
    },
  };

  const days = period === "week" ? 7 : 30;
  const fullHref =
    data?.state === "ready"
      ? `/analytics?clientId=${encodeURIComponent(data.clientId)}&window=${period === "week" ? "7d" : "30d"}`
      : null;

  return (
    <div className="an-stagger mx-auto w-full max-w-6xl space-y-5 px-3 py-5 md:px-6 md:py-6">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Compare by"
          options={[
            { id: "week", label: "Week" },
            { id: "month", label: "Month" },
          ]}
          value={period}
          onChange={(p) => setPeriod(p as SummaryPeriod)}
        />

        {fullHref && (
          <a
            href={fullHref}
            target="_blank"
            rel="noopener noreferrer"
            className="an-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 bg-card/40 px-3 text-[13px] font-medium text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            Open full analytics
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>

      {error ? (
        <EmptyPanel
          title={error}
          body="The analytics database may be busy. Try again in a moment."
          action={
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAttempt((a) => a + 1);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 text-[13px] font-medium hover:bg-muted/60"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
              Try again
            </button>
          }
        />
      ) : !data ? (
        <SummarySkeleton />
      ) : data.state === "not-configured" ? (
        <EmptyPanel title="Analytics isn't set up yet" body="The analytics database isn't connected to the app." />
      ) : data.state === "unlinked" ? (
        isClientUser ? (
          <EmptyPanel
            title="Your analytics aren't connected yet"
            body="Once your accounts are linked, this page shows how each week and month went."
          />
        ) : (
          <EmptyPanel
            title="No analytics client linked"
            body="Link this project to its analytics client to see weekly and monthly results here."
            action={
              settingsHref ? (
                <Link
                  href={settingsHref}
                  className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Link analytics client
                </Link>
              ) : null
            }
          />
        )
      ) : (
        <Summary
          projectId={projectId}
          isClientUser={isClientUser}
          data={data}
          days={days}
          sp={wantsSp ? sp : null}
          activity={activity}
        />
      )}
    </div>
  );
}

function Segmented({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-border/60 bg-muted/50 p-0.5 dark:bg-card/40"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "an-press rounded-md px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
            value === o.id
              ? "bg-background text-foreground shadow-sm dark:bg-primary/15 dark:text-primary"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── Ready state ───────────────────────────────────────────────────────────────

function Summary({
  projectId,
  isClientUser,
  data,
  days,
  sp,
  activity,
}: {
  projectId: string;
  isClientUser: boolean;
  data: Ready;
  days: number;
  sp: SpState | null;
  activity: ActivityState;
}) {
  const [selected, setSelected] = useState<TrendMetric | null>(data.metrics[0]?.key ?? null);
  const metric = data.metrics.find((m) => m.key === selected) ?? data.metrics[0] ?? null;

  return (
    <>
      <VerdictPanel data={data} days={days} />

      {data.metrics.length === 0 ? (
        <EmptyPanel
          title="No platforms connected yet"
          body="Results appear here once leads, calls, search or ads accounts are linked."
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Card className="!gap-0 !py-0 overflow-hidden">
            <div className="hidden grid-cols-[minmax(0,1fr)_5.5rem_7.5rem_5.5rem] gap-3 border-b border-border/60 px-4 py-2.5 text-[11.5px] font-medium text-muted-foreground sm:grid">
              <span>Metric</span>
              <span className="text-right">Last {days} days</span>
              <span className="text-right">Change</span>
              <span className="text-right">{data.period === "week" ? "12 weeks" : "12 months"}</span>
            </div>
            <ul>
              {data.metrics.map((m) => (
                <LedgerRow
                  key={m.key}
                  m={m}
                  active={metric?.key === m.key}
                  onSelect={() => setSelected(m.key)}
                />
              ))}
            </ul>
          </Card>

          {metric && <TrendCard data={data} metric={metric} />}
        </div>
      )}

      <ActivityCards state={activity} days={days} />

      <MapRankingsCard projectId={projectId} />

      {sp && <SearchHighlights sp={sp} days={days} />}

      <Footnotes data={data} />

      <HighlightsSection projectId={projectId} isClientUser={isClientUser} />
    </>
  );
}

// ── Search & profile highlights (top 10s) ────────────────────────────────────

const TOP = 10;

function SearchHighlights({ sp, days }: { sp: SpState; days: number }) {
  const ready = sp.data?.state === "ready" ? sp.data : null;
  const move = ready?.gsc?.keywordMovement ?? null;
  const striking = ready?.gsc?.strikingKeywords ?? null;
  const gbpKw = ready?.gbp?.keywords ?? null;

  return (
    <Card className="!gap-0 !py-0">
      <div className="border-b border-border/60 px-5 py-4">
        <h3 className="text-[15px] font-semibold tracking-tight">Search and profile highlights</h3>
        {move ? (
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Compared with the previous {days} days: {move.counts.improved} keywords moved up,{" "}
            {move.counts.declined} moved down, {move.counts.gained} started showing and{" "}
            {move.counts.lost} stopped showing.
          </p>
        ) : (
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Top {TOP} keywords from Google search and the Business Profile.
          </p>
        )}
      </div>

      {sp.error ? (
        <div className="flex items-center justify-between gap-3 px-5 py-6 text-[13px] text-muted-foreground">
          <span>Keyword highlights couldn&apos;t be loaded.</span>
          <button
            type="button"
            onClick={sp.retry}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 font-medium text-foreground hover:bg-muted/60"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
            Try again
          </button>
        </div>
      ) : !sp.data ? (
        <div className="grid gap-px md:grid-cols-2" aria-busy="true" aria-label="Loading keyword highlights">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2.5 px-5 py-5">
              <div className="h-3.5 w-40 animate-pulse rounded bg-muted" />
              {[0, 1, 2, 3, 4].map((j) => (
                <div key={j} className="h-3 animate-pulse rounded bg-muted/70" />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 [&>*]:border-border/50 md:[&>*:nth-child(odd)]:border-r [&>*:not(:last-child)]:border-b md:[&>*:nth-last-child(2):nth-child(odd)]:border-b-0">
          {move && (
            <KeywordList
              title="Moved up in Google"
              note="Biggest moves first, average position before and now"
              empty="No keyword moved up 3 or more places."
              rows={move.improved.slice(0, TOP).map((k) => ({
                key: k.query,
                label: k.query,
                value: <PositionMove from={k.positionPrior} to={k.position} />,
              }))}
            />
          )}
          {move && (
            <KeywordList
              title="Moved down in Google"
              note="Biggest drops first, average position before and now"
              empty="No keyword dropped 3 or more places."
              rows={move.declined.slice(0, TOP).map((k) => ({
                key: k.query,
                label: k.query,
                value: <PositionMove from={k.positionPrior} to={k.position} />,
              }))}
            />
          )}
          {striking && (
            <KeywordList
              title="Close to the top of Google"
              note="Positions 4 to 20, most searched first"
              empty="No keywords between positions 4 and 20 right now."
              rows={striking.slice(0, TOP).map((k) => ({
                key: k.query,
                label: k.query,
                value: (
                  <span className="tabular-nums">
                    <span className="font-medium text-foreground">{k.position.toFixed(1)}</span>
                    <span className="ml-2 text-muted-foreground">
                      {formatValue("count", k.impressions)} seen
                    </span>
                  </span>
                ),
              }))}
            />
          )}
          {gbpKw && (
            <KeywordList
              title="How people found the Business Profile"
              note="Searches in the last full month (Google reports monthly)"
              empty="Google hasn't reported search terms for this profile yet."
              rows={gbpKw.slice(0, TOP).map((k) => ({
                key: k.keyword,
                label: k.keyword,
                value: (
                  <span className="tabular-nums font-medium text-foreground">
                    {k.impressions != null
                      ? formatValue("count", k.impressions)
                      : `fewer than ${k.threshold ?? 15}`}
                  </span>
                ),
              }))}
            />
          )}
        </div>
      )}
    </Card>
  );
}

function KeywordList({
  title,
  note,
  empty,
  rows,
}: {
  title: string;
  note: string;
  empty: string;
  rows: { key: string; label: string; value: React.ReactNode }[];
}) {
  return (
    <section className="min-w-0 px-5 py-4">
      <h4 className="text-[13.5px] font-semibold">{title}</h4>
      <p className="text-[12px] text-muted-foreground">{note}</p>
      {rows.length === 0 ? (
        <p className="mt-3 text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ol className="mt-2.5 space-y-1">
          {rows.map((r, i) => (
            <li key={r.key} className="flex items-baseline gap-3 text-[13px] leading-6">
              <span className="w-5 shrink-0 text-right text-[11.5px] text-muted-foreground tabular-nums">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate" title={r.label}>
                {r.label}
              </span>
              <span className="shrink-0 text-[12.5px]">{r.value}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function PositionMove({ from, to }: { from: number | null; to: number }) {
  if (from == null) return <span className="text-muted-foreground tabular-nums">{to.toFixed(1)}</span>;
  const better = to < from;
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      <span className="text-muted-foreground">{from.toFixed(1)}</span>
      <span aria-hidden className="text-muted-foreground">→</span>
      <span className={cn("font-medium", TONE_TEXT[better ? "good" : "bad"])}>{to.toFixed(1)}</span>
      <span className="sr-only">{better ? "moved up" : "moved down"}</span>
    </span>
  );
}

function VerdictPanel({ data, days }: { data: Ready; days: number }) {
  const v = verdictFor(data.verdict.tier, days);
  const rated = data.verdict.tier !== "no-data" && data.verdict.tier !== "tracking-issue";
  const score = Math.max(0, Math.min(100, data.verdict.score));
  const lo = Math.min(50, score);
  const width = Math.abs(score - 50);

  return (
    <Card className="!gap-0 !py-0 overflow-hidden">
      <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:p-6">
        <div className="min-w-0">
          <p className="text-[13px] text-muted-foreground">
            {shortRange(data.current.start, data.current.end)}, compared with{" "}
            {shortRange(data.prior.start, data.prior.end)}
          </p>
          <h2 className="mt-1.5 text-[22px] font-semibold leading-tight tracking-tight text-balance md:text-[26px]">
            {v.title}
          </h2>

          {data.bullets.length > 0 && (
            <ul className="mt-4 space-y-2">
              {data.bullets.map((b, i) => (
                <li key={i} className="flex gap-2.5 text-[14px] leading-snug">
                  <span
                    aria-hidden
                    className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", TONE_BG[NARRATIVE_TONE[b.tone]])}
                  />
                  <span>{b.text}</span>
                </li>
              ))}
            </ul>
          )}

          {data.verdict.hint && (
            <p className="mt-4 border-l-2 border-primary/40 pl-3 text-[13px] text-muted-foreground">
              Team note: {data.verdict.hint}
            </p>
          )}
        </div>

        {rated && (
          <div className="self-center">
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] text-muted-foreground">Health score</span>
              <span
                className="tabular-nums"
                title="50 means no change from the previous period"
              >
                <AnimatedNumber
                  value={String(Math.round(score))}
                  className={cn("text-[28px] font-semibold leading-none", TONE_TEXT[v.tone])}
                />
                <span className="ml-1 text-[13px] text-muted-foreground">/ 100</span>
              </span>
            </div>
            <div
              className="relative mt-4 h-2 rounded-full bg-muted dark:bg-foreground/10"
              role="img"
              aria-label={`Health score ${Math.round(score)} out of 100, where 50 means no change`}
            >
              <div
                className={cn(
                  "absolute inset-y-0 rounded-full motion-safe:transition-[width,left] motion-safe:duration-700",
                  TONE_BG[v.tone]
                )}
                style={{ left: `${lo}%`, width: `${width}%` }}
              />
              <span aria-hidden className="absolute -top-1.5 left-1/2 h-5 w-px -translate-x-1/2 bg-foreground/40" />
              <span
                aria-hidden
                className={cn(
                  "absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-background shadow-sm",
                  TONE_BG[v.tone]
                )}
                style={{ left: `${score}%` }}
              />
            </div>
            <div className="mt-2.5 flex justify-between text-[12px] text-muted-foreground">
              <span>Worse</span>
              <span>Same as before</span>
              <span>Better</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function LedgerRow({
  m,
  active,
  onSelect,
}: {
  m: SummaryMetric;
  active: boolean;
  onSelect: () => void;
}) {
  const meta = METRIC_META[m.key];
  const change = describeChange(meta, m.current, m.prior, m.deltaPct);
  const Arrow = change.arrow === "up" ? ArrowUpRight : change.arrow === "down" ? ArrowDownRight : null;

  return (
    <li className="border-b border-border/50 last:border-b-0">
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        className={cn(
          "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition sm:grid-cols-[minmax(0,1fr)_5.5rem_7.5rem_5.5rem]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50",
          active ? "bg-primary/[0.07]" : "hover:bg-muted/50"
        )}
      >
        <span className="min-w-0">
          <span className={cn("block truncate text-[14px] font-medium", active && "text-primary")}>
            {meta.label}
          </span>
          <span className="block truncate text-[12px] text-muted-foreground">{meta.help}</span>
        </span>
        <span className="text-right">
          <span className="block text-[16px] font-semibold tabular-nums">
            {formatValue(meta.format, m.current)}
          </span>
          <span className="block text-[11.5px] text-muted-foreground tabular-nums">
            was {formatValue(meta.format, m.prior)}
          </span>
        </span>
        <span
          className={cn(
            "col-start-1 inline-flex items-center gap-1 text-[13px] font-medium tabular-nums sm:col-start-auto sm:justify-end",
            TONE_TEXT[change.tone]
          )}
        >
          {Arrow && <Arrow className="h-3.5 w-3.5" aria-hidden />}
          {change.text}
        </span>
        <span className="flex justify-end">
          <MiniBars series={m.series} invert={meta.format === "position"} />
        </span>
      </button>
    </li>
  );
}

/** Heights 0–1 per bucket. Position is inverted: a better (lower) place is taller. */
function heights(series: (number | null)[], invert: boolean): (number | null)[] {
  const vals = series.filter((v): v is number => v != null);
  if (vals.length === 0) return series.map(() => null);
  if (!invert) {
    const max = Math.max(...vals);
    return series.map((v) => (v == null ? null : max > 0 ? v / max : 0));
  }
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min;
  return series.map((v) => (v == null ? null : span === 0 ? 0.6 : 0.15 + (0.85 * (max - v)) / span));
}

function MiniBars({ series, invert }: { series: (number | null)[]; invert: boolean }) {
  const h = heights(series, invert);
  return (
    <span aria-hidden className="flex h-7 w-[5.5rem] items-end gap-[2px]">
      {h.map((v, i) => (
        <span
          key={i}
          className={cn(
            "flex-1 rounded-[1px]",
            v == null
              ? "h-px bg-border"
              : i === h.length - 1
                ? "bg-primary"
                : "bg-primary/30"
          )}
          style={v == null ? undefined : { height: `${Math.max(6, v * 100)}%` }}
        />
      ))}
    </span>
  );
}

function TrendCard({ data, metric }: { data: Ready; metric: SummaryMetric }) {
  const meta = METRIC_META[metric.key];
  const isGbp = metric.key === "profileActions" || metric.key === "profileViews";
  const buckets = (isGbp ? data.gbpBuckets : null) ?? data.buckets;
  const last = metric.series.length - 1;
  const [hover, setHover] = useState<number | null>(null);
  const idx = hover ?? last;
  const h = heights(metric.series, meta.format === "position");
  const unit = data.period === "week" ? "7 days" : "30 days";
  const b = buckets[idx];
  const peak = Math.max(0, ...metric.series.filter((v): v is number => v != null));

  return (
    <Card className="!gap-0 !py-0">
      <div className="flex h-full flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-tight">{meta.label}</h3>
            <p className="text-[12.5px] text-muted-foreground">
              {meta.format === "position"
                ? `Average for each ${unit}. Higher on the chart is better.`
                : `Each bar is ${unit}, newest on the right.`}
            </p>
          </div>
          <BarChart3 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </div>

        {/* Readout for the hovered (or newest) bucket */}
        <p className="mt-4 text-[13px] text-muted-foreground" aria-live="polite">
          {b && shortRange(b.start, bucketLastDay(b.end))}
          {": "}
          <span className="font-semibold text-foreground tabular-nums">
            {metric.series[idx] == null ? "no data" : formatValue(meta.format, metric.series[idx])}
          </span>
        </p>

        <div className="relative mt-3 flex-1">
          {meta.format !== "position" && peak > 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border">
              <span className="absolute -top-2.5 right-0 bg-card px-1 text-[11px] text-muted-foreground tabular-nums">
                {formatValue(meta.format, peak)}
              </span>
            </div>
          )}
          {/* Keyed on the metric and period: picking another metric grows its bars in. */}
          <div
            key={`${metric.key}:${data.period}`}
            className="flex h-44 items-end gap-1.5 border-b border-border sm:gap-2"
            onMouseLeave={() => setHover(null)}
          >
            {h.map((v, i) => {
              const bk = buckets[i];
              const label = `${bk ? shortRange(bk.start, bucketLastDay(bk.end)) : ""}: ${
                metric.series[i] == null ? "no data" : formatValue(meta.format, metric.series[i])
              }`;
              const isActive = i === idx;
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={label}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="group relative flex h-full flex-1 items-end focus-visible:outline-none"
                >
                  {v == null ? (
                    <span className="h-px w-full border-t border-dashed border-muted-foreground/40" />
                  ) : meta.format === "position" ? (
                    <span className="relative h-full w-full">
                      <span
                        className={cn(
                          "absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rounded-full",
                          i === last ? "bg-primary" : "bg-primary/40",
                          isActive && "ring-2 ring-primary/40 ring-offset-2 ring-offset-card"
                        )}
                        style={{ bottom: `${v * 92}%` }}
                      />
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "an-bar-y w-full rounded-t-[3px] transition-colors group-focus-visible:ring-2 group-focus-visible:ring-primary/50",
                        i === last ? "bg-primary" : isActive ? "bg-primary/55" : "bg-primary/25"
                      )}
                      style={{ height: `${Math.max(2, v * 100)}%`, "--i": i } as React.CSSProperties}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums">
            <span>{buckets[0] && shortDate(buckets[0].start)}</span>
            <span>{buckets[last] && `to ${shortDate(bucketLastDay(buckets[last].end))}`}</span>
          </div>
        </div>
      </div>
    </Card>
  );
}

function Footnotes({ data }: { data: Ready }) {
  const lag: string[] = [];
  if (data.gscDataThrough && data.gscDataThrough < data.current.end) {
    lag.push(`Google Search data runs through ${shortDate(data.gscDataThrough)}`);
  }
  if (data.gbpDataThrough && data.gbpDataThrough < data.current.end) {
    lag.push(`Business Profile data through ${shortDate(data.gbpDataThrough)}`);
  }
  const stale = data.gbpStale ?? [];
  if (lag.length === 0 && data.notConnected.length === 0 && stale.length === 0) return null;

  return (
    <div className="space-y-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
      {lag.length > 0 && (
        <p>
          {lag.join(" and ")}. Google reports these a few days late, so the newest days can look low
          {data.gbpDataThrough && data.gbpDataThrough < data.current.end
            ? "; Business Profile periods end on its last reported day."
            : "."}
        </p>
      )}
      {stale.length > 0 && (
        <p>
          Business Profile stopped updating
          {stale.length === 1
            ? ` on ${shortDate(stale[0].lastDate)}`
            : ` for ${stale.length} locations (last on ${shortDate(stale.map((s) => s.lastDate).sort().at(-1)!)})`}
          ; its numbers are left out until it updates again.
        </p>
      )}
      {data.notConnected.length > 0 && (
        <p>
          Not connected for this client: {data.notConnected.join(", ")}.{" "}
          <Link href="/analytics/clients" className="underline underline-offset-2 hover:text-foreground">
            Link accounts on the Clients page
          </Link>
        </p>
      )}
    </div>
  );
}

// ── States ────────────────────────────────────────────────────────────────────

function EmptyPanel({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="!py-0">
      <div className="flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
          <BarChart3 className="h-5 w-5 text-primary" aria-hidden />
        </span>
        <p className="mt-4 text-[15px] font-semibold">{title}</p>
        <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{body}</p>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </Card>
  );
}

function SummarySkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading analytics">
      <div className="h-[168px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="h-[420px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />
        <div className="h-[320px] animate-pulse rounded-2xl bg-muted/60 dark:bg-card/50" />
      </div>
    </div>
  );
}
