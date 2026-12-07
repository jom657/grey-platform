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
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GaSection as GaData } from "@/lib/analytics/detailed-types";

export function GaView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: GaData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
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
      <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />

      <SectionTitle
        title="Headline metrics"
        subtitle={sub("vs equal-length prior period")}
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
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
                          color="var(--accent, #64748B)"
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

      {/* Engagement by source/medium — already fetched on the section, surfaced
          here. Engagement rate (engaged ÷ sessions) reveals which channels send
          traffic that sticks vs bounces. Works in portfolio + single-client. */}
      {data.sourceMedium.length > 0 && (
        <>
          <SectionTitle
            title="Engagement by source / medium"
            subtitle={sub("Which channels send traffic that sticks")}
          />
          <TableCard title="Source / medium">
            <DataTable>
              <thead>
                <tr>
                  <Th>Source / medium</Th>
                  <Th align="right">Sessions</Th>
                  <Th align="right">Δ</Th>
                  <Th align="right">Engaged</Th>
                  <Th align="right">Engagement rate</Th>
                  <Th align="right">Δ rate</Th>
                  <Th align="right">Events</Th>
                </tr>
              </thead>
              <tbody>
                {data.sourceMedium.slice(0, 12).map((sm, i) => {
                  const rate = sm.sessions > 0 ? sm.engaged_sessions / sm.sessions : 0;
                  const priorRate =
                    sm.sessionsPrior != null &&
                    sm.sessionsPrior > 0 &&
                    sm.engagedSessionsPrior != null
                      ? sm.engagedSessionsPrior / sm.sessionsPrior
                      : null;
                  return (
                    <tr key={i}>
                      <Td>
                        <span style={{ color: "var(--text-0, currentColor)" }}>
                          {sm.source_medium}
                        </span>
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(sm.sessions)}
                      </Td>
                      <Td align="right">
                        <DeltaPill current={sm.sessions} prior={sm.sessionsPrior} />
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(sm.engaged_sessions)}
                      </Td>
                      <Td align="right" mono>
                        {fmtPct(rate, 1)}
                      </Td>
                      <Td align="right">
                        <DeltaPill current={rate} prior={priorRate} />
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(sm.event_count)}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableCard>
        </>
      )}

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

      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
        {/* Users by country — magnet pipeline already exposes a per-country
            rollup on the GaSection; render the top 10 with a share bar and
            a Δ-vs-prior pill so admins can spot geographic shifts at a glance. */}
        <TableCard title="Users by country">
          <DataTable>
            <thead>
              <tr>
                <Th>Country</Th>
                <Th align="right">Active users</Th>
                <Th width="28%">Share</Th>
                <Th align="right">Δ vs prior</Th>
              </tr>
            </thead>
            <tbody>
              {data.usersByCountry.slice(0, 10).map((c, i) => {
                const max = data.usersByCountry[0]?.active_users ?? 1;
                return (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {c.country || "(unknown)"}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(c.active_users)}
                    </Td>
                    <Td>
                      <ProgressBar
                        value={c.active_users}
                        max={max}
                        color="#fb7185"
                      />
                    </Td>
                    <Td align="right">
                      <DeltaPill
                        current={c.active_users}
                        prior={c.activeUsersPrior}
                      />
                    </Td>
                  </tr>
                );
              })}
              {data.usersByCountry.length === 0 && (
                <tr>
                  <Td>
                    <span
                      className="text-[12.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      No country data in this window.
                    </span>
                  </Td>
                </tr>
              )}
            </tbody>
          </DataTable>
        </TableCard>

        {/* Events — most-fired GA4 events for the window. Useful for verifying
            tag deployments (purchase, lead, click) and for diagnosing the
            "tracking issue" tier (zero conversions despite paid traffic). */}
        <TableCard title="Events">
          <DataTable>
            <thead>
              <tr>
                <Th>Event</Th>
                <Th align="right">Count</Th>
                <Th width="28%">Share</Th>
                <Th align="right">Δ vs prior</Th>
              </tr>
            </thead>
            <tbody>
              {data.topEvents.slice(0, 10).map((e, i) => {
                const max = data.topEvents[0]?.count ?? 1;
                return (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {e.event_name}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(e.count)}
                    </Td>
                    <Td>
                      <ProgressBar
                        value={e.count}
                        max={max}
                        color="var(--accent, #64748B)"
                      />
                    </Td>
                    <Td align="right">
                      <DeltaPill current={e.count} prior={e.countPrior} />
                    </Td>
                  </tr>
                );
              })}
              {data.topEvents.length === 0 && (
                <tr>
                  <Td>
                    <span
                      className="text-[12.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      No events tracked in this window.
                    </span>
                  </Td>
                </tr>
              )}
            </tbody>
          </DataTable>
        </TableCard>
      </div>
    </div>
  );
}
