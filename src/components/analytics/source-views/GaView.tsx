"use client";

// Google Analytics per-source view. Layout:
//   1. Headline KPIs — 6-col grid
//   2. Daily Sessions chart
//   3. Channels table + Device Mix donut — 2-col grid

import { AreaSparkline, ShareDonut } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  ProgressBar,
  DeltaPill,
  fmtNum,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GaSection as GaData } from "@/lib/magnet/detailed-types";

export function GaView({
  data,
  meta,
  scopeLabel,
}: {
  data: GaData;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const s = data.summary;
  const p = data.priorSummary;

  // Daily sessions = total_users series (closest proxy; magnet schema does
  // not split sessions per day).
  const daily = data.keyMetricsDaily.map((d) => ({
    date: d.date,
    value: d.total_users,
  }));
  const totalUsersSum = daily.reduce((sum, d) => sum + d.value, 0);

  // Device donut placeholder — we don't have a real device split. Synthesize
  // a single "All devices" slice so the donut still renders. Replace once
  // the magnet pipeline exposes ga_by_device.
  const deviceData = [
    { label: "All devices", value: Math.max(s.totalUsers, 1) },
  ];

  // Compute share % per channel based on this period's session total.
  const channelTotal = data.sessionsByChannel.reduce(
    (sum, c) => sum + c.sessions,
    0
  );

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <SectionTitle
        title="Headline metrics"
        subtitle="vs equal-length prior period"
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <SourceKpiCard
          label="Active users"
          value={fmtNum(s.activeUsers)}
          context={p ? `vs ${fmtNum(p.activeUsers)} prior` : undefined}
          current={s.activeUsers}
          prior={p?.activeUsers}
        />
        <SourceKpiCard
          label="New users"
          value={fmtNum(s.newUsers)}
          context={p ? `vs ${fmtNum(p.newUsers)} prior` : undefined}
          current={s.newUsers}
          prior={p?.newUsers}
        />
        <SourceKpiCard
          label="Total users"
          value={fmtNum(s.totalUsers)}
          context={p ? `vs ${fmtNum(p.totalUsers)} prior` : undefined}
          current={s.totalUsers}
          prior={p?.totalUsers}
        />
        <SourceKpiCard
          label="Events"
          value={fmtNum(s.eventCount)}
          context={p ? `vs ${fmtNum(p.eventCount)} prior` : undefined}
          current={s.eventCount}
          prior={p?.eventCount}
        />
        <SourceKpiCard
          label="Channels"
          value={fmtNum(data.sessionsByChannel.length)}
          context={`${data.sourceMedium.length} source/medium pairs`}
        />
        <SourceKpiCard
          label="Top pages"
          value={fmtNum(data.topPages.length)}
          context="Tracked this window"
        />
      </div>

      {daily.length > 0 && (
        <ChartCard
          title="Daily users"
          subtitle="All channels"
          right={
            <span
              className="text-[13px] font-semibold tabular-nums"
              style={{ color: "var(--text-0, currentColor)" }}
            >
              Total {fmtNum(totalUsersSum)}
            </span>
          }
        >
          <AreaSparkline
            buckets={daily}
            accent="text-rose-400"
            label="ga-daily-users"
            height={280}
          />
        </ChartCard>
      )}

      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
        <TableCard title="Channels">
          <DataTable>
            <thead>
              <tr>
                <Th>Channel</Th>
                <Th align="right">Sessions</Th>
                <Th width="30%">Share</Th>
              </tr>
            </thead>
            <tbody>
              {data.sessionsByChannel.slice(0, 8).map((c, i) => {
                const share = channelTotal > 0 ? (c.sessions / channelTotal) * 100 : 0;
                return (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {c.channel}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(c.sessions)}
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <ProgressBar
                          value={c.sessions}
                          max={data.sessionsByChannel[0]?.sessions ?? 1}
                          color="var(--accent, #18cfe3)"
                        />
                        <span
                          className="text-[11px] tabular-nums shrink-0 w-9 text-right"
                          style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                        >
                          {Math.round(share)}%
                        </span>
                      </div>
                    </Td>
                  </tr>
                );
              })}
              {data.sessionsByChannel.length === 0 && (
                <tr>
                  <Td>
                    <span
                      className="text-[12.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      No channel data.
                    </span>
                  </Td>
                </tr>
              )}
            </tbody>
          </DataTable>
        </TableCard>

        <ChartCard title="Device mix" subtitle="Active users by device category">
          <ShareDonut data={deviceData} unit="users" accent="primary" />
        </ChartCard>
      </div>

      {data.topPages.length > 0 && (
        <TableCard title="Top pages">
          <DataTable>
            <thead>
              <tr>
                <Th>Page</Th>
                <Th align="right">Views</Th>
                <Th align="right">Δ vs prior</Th>
              </tr>
            </thead>
            <tbody>
              {data.topPages.slice(0, 10).map((pg, i) => (
                <tr key={i}>
                  <Td>
                    <span style={{ color: "var(--text-0, currentColor)" }}>
                      {pg.page_title}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(pg.views)}
                  </Td>
                  <Td align="right">
                    <DeltaPill current={pg.views} prior={pg.viewsPrior} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableCard>
      )}
    </div>
  );
}
