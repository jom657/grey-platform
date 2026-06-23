"use client";

// GHL Calls per-source view. Layout:
//   1. Headline KPIs — 6-col grid
//   2. Two-card row: Daily Call Volume + Time of Day hour-heatmap
//   3. Recent calls table

import { format } from "date-fns";
import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  HourHeat,
  Chip,
  ProgressBar,
  fmtNum,
  fmtDuration,
  fmtPct,
} from "../source-primitives";
import { RefreshCw } from "lucide-react";
import type { SourceMeta } from "../source-registry";
import type { GhlCallsSection as CallsData } from "@/lib/magnet/detailed-types";

const OUTCOME_TONE: Record<
  string,
  { bg: string; color: string }
> = {
  Answered: {
    bg: "var(--pos-soft, rgba(54,211,153,0.12))",
    color: "var(--pos, #36d399)",
  },
  Booked: {
    bg: "var(--pos-soft, rgba(54,211,153,0.12))",
    color: "var(--pos, #36d399)",
  },
  Missed: {
    bg: "var(--neg-soft, rgba(248,113,113,0.12))",
    color: "var(--neg, #f87171)",
  },
  "Voice Mail": {
    bg: "var(--warn-soft, rgba(251,191,36,0.12))",
    color: "var(--warn, #fbbf24)",
  },
  Voicemail: {
    bg: "var(--warn-soft, rgba(251,191,36,0.12))",
    color: "var(--warn, #fbbf24)",
  },
};

function outcomePill(status: string | null) {
  if (!status)
    return { bg: "rgba(255,255,255,0.05)", color: "var(--text-2)" };
  return (
    OUTCOME_TONE[status] ?? {
      bg: "rgba(255,255,255,0.05)",
      color: "var(--text-2)",
    }
  );
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return iso;
  const diffMin = Math.round((Date.now() - then) / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return format(new Date(iso), "MMM d, h:mma");
}

export function CallsView({
  data,
  meta,
  scopeLabel,
  hideHeader = false,
}: {
  data: CallsData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** Skip the SourceHeader chrome when this view is composed inside
   *  another (e.g. the combined GhlView). */
  hideHeader?: boolean;
}) {
  const s = data.summary;
  const p = data.priorSummary;
  const accent = "var(--c-organic, #34d399)";

  // Build the 24-hour heatmap from the recent calls (the magnet schema
  // doesn't carry a pre-bucketed hour-of-day rollup yet; we synthesize it
  // here so the chrome always has data when the call log is non-empty).
  const hourBuckets = new Map<number, number>();
  for (const c of data.recent) {
    const h = new Date(c.event_time).getHours();
    if (Number.isFinite(h)) hourBuckets.set(h, (hourBuckets.get(h) ?? 0) + 1);
  }
  const hourData = Array.from(hourBuckets.entries()).map(([hour, value]) => ({
    hour,
    value,
  }));

  // Find peak window from the bucketed data
  const peakHour = [...hourData].sort((a, b) => b.value - a.value)[0]?.hour;
  const afterHoursCount = data.recent.filter((c) => {
    const h = new Date(c.event_time).getHours();
    return h < 8 || h >= 18;
  }).length;
  const afterHoursPct =
    data.recent.length > 0
      ? Math.round((afterHoursCount / data.recent.length) * 100)
      : 0;

  // Derive answered / missed / voicemail breakdowns from byStatus
  const byStatusMap = new Map(
    data.byStatus.map((r) => [r.call_status, r.count])
  );
  const answered =
    (byStatusMap.get("Answered") ?? 0) + (byStatusMap.get("Booked") ?? 0);
  const missed = byStatusMap.get("Missed") ?? 0;
  const voicemail =
    (byStatusMap.get("Voice Mail") ?? 0) + (byStatusMap.get("Voicemail") ?? 0);
  const answeredRate = s.total > 0 ? answered / s.total : 0;
  const missedRate = s.total > 0 ? missed / s.total : 0;

  return (
    <div className="space-y-5">
      {!hideHeader && <SourceHeader meta={meta} scopeLabel={scopeLabel} />}

      {!hideHeader && (
        <SectionTitle
          title="Headline metrics"
          subtitle="vs equal-length prior period"
        />
      )}

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <SourceKpiCard
          label="Total calls"
          value={fmtNum(s.total)}
          context={p ? `vs ${fmtNum(p.total)} prior` : undefined}
          current={s.total}
          prior={p?.total}
        />
        <SourceKpiCard
          label="Answered"
          value={fmtNum(answered)}
          context={s.total > 0 ? `${fmtPct(answeredRate, 1)} pickup` : "—"}
          current={answered}
        />
        <SourceKpiCard
          label="Missed"
          value={fmtNum(missed)}
          context={s.total > 0 ? fmtPct(missedRate, 1) : "—"}
          current={missed}
          invertDelta
        />
        <SourceKpiCard
          label="Voicemail"
          value={fmtNum(voicemail)}
          context={
            s.total > 0
              ? fmtPct(voicemail / s.total, 1)
              : "—"
          }
          current={voicemail}
        />
        <SourceKpiCard
          label="Avg duration"
          value={fmtDuration(s.avgDurationSeconds)}
          context={
            p ? `vs ${fmtDuration(p.avgDurationSeconds)} prior` : undefined
          }
          current={s.avgDurationSeconds}
          prior={p?.avgDurationSeconds}
        />
        <SourceKpiCard
          label="After hours"
          value={fmtNum(afterHoursCount)}
          context={`${afterHoursPct}% of recent`}
          current={afterHoursCount}
        />
      </div>

      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
        {data.daily.length > 0 ? (
          <ChartCard
            title="Daily call volume"
            subtitle="All directions, all statuses"
            right={
              <span
                className="text-[13px] font-semibold tabular-nums"
                style={{ color: "var(--text-0, currentColor)" }}
              >
                Total {fmtNum(s.total)}
              </span>
            }
          >
            <AreaSparkline
              buckets={data.daily.map((d) => ({
                date: d.date,
                value: d.count,
              }))}
              accent="text-emerald-400"
              label="calls-daily"
              height={220}
            />
          </ChartCard>
        ) : (
          <ChartCard title="Daily call volume" subtitle="—">
            <p className="text-[12px] text-muted-foreground py-8 text-center">
              No call activity in this window.
            </p>
          </ChartCard>
        )}

        <ChartCard
          title="Time of day"
          subtitle="Bucketed by hour, last calls in window"
          right={<Chip>Last {data.recent.length} calls</Chip>}
        >
          {hourData.length > 0 ? (
            <>
              <HourHeat data={hourData} color={accent} />
              <p
                className="text-[11.5px] mt-7"
                style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
              >
                {peakHour != null
                  ? `Peak window: ${peakHour}:00 · ${afterHoursPct}% land after-hours.`
                  : "Peak window will surface once we have more activity."}
              </p>
            </>
          ) : (
            <p className="text-[12px] text-muted-foreground py-8 text-center">
              No call activity to map.
            </p>
          )}
        </ChartCard>
      </div>

      {/* Call quality — qualified conversations vs hangups/voicemail, and how
          many callers are fresh leads. From duration + caller history. */}
      <SectionTitle
        title="Call quality"
        subtitle="Qualified conversations & fresh leads"
      />
      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard
          label="Qualified calls"
          value={fmtNum(data.quality.qualifiedCount)}
          context={
            s.total > 0
              ? `${fmtPct(data.quality.qualifiedRate, 0)} of calls · ≥60s`
              : "—"
          }
        />
        <SourceKpiCard
          label="Connected rate"
          value={s.total > 0 ? fmtPct(data.quality.connectedRate, 0) : "—"}
          context="Answered or booked"
        />
        <SourceKpiCard
          label="New callers"
          value={fmtNum(data.quality.newCallers)}
          context="First-time numbers"
        />
        <SourceKpiCard
          label="Returning callers"
          value={fmtNum(data.quality.returningCallers)}
          context="Called before"
        />
      </div>

      <TableCard title="Call duration mix">
        {(() => {
          const buckets = data.quality.durationBuckets;
          const max = Math.max(1, ...buckets.map((b) => b.count));
          const total = buckets.reduce((sum, b) => sum + b.count, 0);
          if (total === 0) {
            return (
              <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                No calls in this window.
              </div>
            );
          }
          return (
            <DataTable>
              <thead>
                <tr>
                  <Th>Length</Th>
                  <Th align="right">Calls</Th>
                  <Th width="45%">Share</Th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((b, i) => (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {b.label}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(b.count)}
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <ProgressBar value={b.count} max={max} color={accent} />
                        <span
                          className="text-[11px] tabular-nums shrink-0 w-9 text-right"
                          style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                        >
                          {Math.round((b.count / total) * 100)}%
                        </span>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          );
        })()}
      </TableCard>

      <TableCard
        title="Recent calls"
        right={
          <Chip>
            <RefreshCw className="h-3 w-3" />
            Live
          </Chip>
        }
      >
        <DataTable>
          <thead>
            <tr>
              <Th>Contact</Th>
              <Th>Number</Th>
              <Th>Direction</Th>
              <Th>Outcome</Th>
              <Th align="right">Duration</Th>
              <Th align="right">When</Th>
            </tr>
          </thead>
          <tbody>
            {data.recent.slice(0, 12).map((c, i) => {
              const tone = outcomePill(c.call_status);
              return (
                <tr key={i}>
                  <Td>
                    <span style={{ color: "var(--text-0, currentColor)" }}>
                      {c.contact_name ?? "Unknown"}
                    </span>
                  </Td>
                  <Td mono>{c.contact_phone ?? c.from_number ?? "—"}</Td>
                  <Td>
                    <span
                      className="text-[12px]"
                      style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
                    >
                      {c.direction ?? "—"}
                    </span>
                  </Td>
                  <Td>
                    {c.call_status ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2 h-[22px] text-[10.5px] font-medium"
                        style={{
                          background: tone.bg,
                          color: tone.color,
                        }}
                      >
                        {c.call_status}
                      </span>
                    ) : (
                      <span
                        className="text-[12px]"
                        style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                      >
                        —
                      </span>
                    )}
                  </Td>
                  <Td align="right" mono>
                    {fmtDuration(c.duration_seconds)}
                  </Td>
                  <Td align="right">
                    <span
                      className="text-[12px] tabular-nums"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      {timeAgo(c.event_time)}
                    </span>
                  </Td>
                </tr>
              );
            })}
            {data.recent.length === 0 && (
              <tr>
                <Td>
                  <span
                    className="text-[12.5px]"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    No recent calls.
                  </span>
                </Td>
              </tr>
            )}
          </tbody>
        </DataTable>
      </TableCard>
    </div>
  );
}
