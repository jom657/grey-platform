"use client";

// Rank Tracker — live Google SERP positions for the client's top GSC queries via
// DataForSEO. Single-client, on-demand (slow + costs per keyword), 24h cache.

import { Loader2, MapPin } from "lucide-react";
import { getRankTracker } from "@/actions/analytics";
import { SourceHeader } from "../SourceHeader";
import { SnapshotControls } from "../SnapshotControls";
import { useOnDemandData } from "../use-ondemand-data";
import { InsightBanner } from "../InsightBanner";
import { ShareDonut } from "../charts";
import { TableCard, DataTable, Th, Td, Chip, fmtNum } from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { RankTrackerResult } from "@/lib/dataforseo/rank-tracker";

function posColor(pos: number | null): string {
  if (pos == null) return "var(--text-3, #64748b)";
  if (pos <= 3) return "var(--pos, #36d399)";
  if (pos <= 10) return "var(--warn, #fbbf24)";
  return "var(--neg, #f87171)";
}

// Plain stat block (no card chrome) — sits inside the overview card.
function StatBlock({
  label,
  value,
  sub,
  color,
  badge,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
  badge?: { text: string; color: string };
}) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        {badge && (
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide"
            style={{
              color: badge.color,
              background: `color-mix(in oklab, ${badge.color} 15%, transparent)`,
            }}
          >
            {badge.text}
          </span>
        )}
      </div>
      <div
        className="mt-1.5 text-[30px] font-semibold leading-none tabular-nums"
        style={{ color: color ?? "var(--text-0, currentColor)" }}
      >
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[11.5px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function RankTrackerView({
  magnetClientId,
  meta,
  scopeLabel,
}: {
  magnetClientId: number | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const cacheKey = magnetClientId != null ? `rank-tracker:${magnetClientId}` : null;
  const { data, error, pending, refresh } = useOnDemandData<RankTrackerResult>(
    cacheKey,
    (refresh) => getRankTracker(magnetClientId as number, { refresh })
  );

  const notConfigured = (reason: string) => {
    const msg =
      reason === "no-key"
        ? "DataForSEO not configured — set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to enable Rank Tracker."
        : reason === "no-website"
          ? "No website on file for this client — add one to track rankings."
          : reason === "no-keywords"
            ? "No Search Console queries in the last 30 days to track."
            : "Analytics data source not configured.";
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
        {msg}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <SnapshotControls
        fetchedAt={data?.configured ? data.fetchedAt : null}
        pending={pending}
        onRefresh={refresh}
        caveat="Live US desktop SERP · top queries from Search Console"
      />

      {pending && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Checking live SERPs… this can take ~10–30s.
        </div>
      )}

      {error && !pending && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {!pending && data && !data.configured && notConfigured(data.reason)}

      {!pending && data && data.configured && (
        <>
          {(() => {
            const avg = data.avgPosition;
            const avgColor = posColor(avg == null ? null : Math.round(avg));
            const avgBadge =
              avg == null
                ? undefined
                : avg <= 3
                  ? { text: "EXCELLENT", color: "var(--pos, #36d399)" }
                  : avg <= 10
                    ? { text: "GOOD", color: "var(--warn, #fbbf24)" }
                    : { text: "NEEDS WORK", color: "var(--neg, #f87171)" };
            const topPct = data.rows.length
              ? Math.round((data.topRankingCount / data.rows.length) * 100)
              : 0;
            return (
              // One overview card: donut on the left, stats filling the right.
              <div className="analytics-subcard rounded-2xl p-6">
                <div className="mb-5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  Ranking overview
                </div>
                <div className="flex flex-col gap-8 xl:flex-row xl:items-center xl:gap-10">
                  <div className="w-full max-w-md xl:w-[340px] xl:shrink-0">
                    <ShareDonut
                      data={[
                        { label: "Top 3", value: data.rows.filter((r) => r.position != null && r.position <= 3).length },
                        { label: "4–10", value: data.rows.filter((r) => r.position != null && r.position > 3 && r.position <= 10).length },
                        { label: "11–20", value: data.rows.filter((r) => r.position != null && r.position > 10 && r.position <= 20).length },
                        { label: "Not ranking", value: data.rows.filter((r) => r.position == null).length },
                      ]}
                      unit="keywords"
                    />
                  </div>
                  <div className="hidden self-stretch border-l border-border/40 xl:block" />
                  <div className="grid flex-1 grid-cols-1 gap-6 sm:grid-cols-3 sm:gap-4">
                    <StatBlock
                      label="Avg position"
                      value={avg == null ? "—" : avg.toFixed(1)}
                      sub={`for ${data.domain}`}
                      color={avgColor}
                      badge={avgBadge}
                    />
                    <StatBlock
                      label="In top 3"
                      value={fmtNum(data.topRankingCount)}
                      sub={`${topPct}% of ${data.rows.length} tracked`}
                    />
                    <StatBlock
                      label="Keywords tracked"
                      value={fmtNum(data.rows.length)}
                      sub={data.location}
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          {(() => {
            const notRanking = data.rows.filter((r) => r.position == null).length;
            const total = data.rows.length;
            const top3 = data.topRankingCount;
            const tone =
              total > 0 && top3 / total >= 0.5
                ? "good"
                : notRanking > total / 2
                  ? "warn"
                  : "info";
            const title =
              data.avgPosition != null && data.avgPosition <= 3
                ? "Ranking strongly"
                : notRanking > total / 2
                  ? "Room to grow"
                  : "Mixed rankings";
            return (
              <InsightBanner tone={tone} title={title}>
                Ranking in the top 3 for {top3} of {total} tracked keywords.
                {notRanking > 0
                  ? ` ${notRanking} aren't ranking in the top 20 — prioritise these with dedicated pages, internal links, and content depth.`
                  : " Every tracked keyword is on page one — defend these positions."}
                {data.rows.some((r) => r.inLocalPack)
                  ? " You appear in the local pack for some queries — keep the Google Business Profile strong to hold it."
                  : ""}
              </InsightBanner>
            );
          })()}

          <TableCard title="Live rankings">
            <DataTable>
              <thead>
                <tr>
                  <Th>Keyword</Th>
                  <Th align="right">Position</Th>
                  <Th>SERP features</Th>
                  <Th>Top competitors</Th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {r.keyword}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {r.position == null ? (
                        <span className="text-[12px] text-muted-foreground">—</span>
                      ) : (
                        <span
                          className="inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-bold tabular-nums"
                          style={{
                            color: posColor(r.position),
                            background: `color-mix(in oklab, ${posColor(r.position)} 16%, transparent)`,
                          }}
                        >
                          #{r.position}
                        </span>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {r.inLocalPack && (
                          <Chip>
                            <MapPin className="h-3 w-3" />
                            In local pack
                          </Chip>
                        )}
                        {r.features.map((f) => (
                          <Chip key={f}>{f}</Chip>
                        ))}
                        {r.features.length === 0 && !r.inLocalPack && (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </div>
                    </Td>
                    <Td>
                      <span
                        className="text-[11.5px]"
                        style={{
                          color: "var(--text-2, currentColor)",
                          fontFamily: "var(--font-geist-mono, monospace)",
                        }}
                      >
                        {r.topCompetitors.join(", ") || "—"}
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableCard>
        </>
      )}
    </div>
  );
}
