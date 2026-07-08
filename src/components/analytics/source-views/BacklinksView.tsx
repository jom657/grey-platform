"use client";

// Backlinks / domain authority via DataForSEO. Single-client, on-demand, 24h
// cache. Summary metrics + top referring domains.

import { Loader2 } from "lucide-react";
import { getBacklinks } from "@/actions/analytics";
import { SourceHeader } from "../SourceHeader";
import { SnapshotControls } from "../SnapshotControls";
import { useOnDemandData } from "../use-ondemand-data";
import { InsightBanner } from "../InsightBanner";
import { ScoreGauge } from "../charts";
import { TableCard, DataTable, Th, Td, ProgressBar, fmtNum } from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { BacklinksResult } from "@/lib/dataforseo/backlinks";

function Tile({
  label,
  value,
  sub,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
}) {
  return (
    <div className="analytics-subcard rounded-xl p-4">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className="mt-1 text-[26px] font-semibold tabular-nums leading-none"
        style={{ color: color ?? "var(--text-0, currentColor)" }}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

// DataForSEO rank is 0–1000; spam score 0–100 (higher = worse).
function rankColor(rank: number): string {
  if (rank >= 400) return "var(--pos, #36d399)";
  if (rank >= 150) return "var(--warn, #fbbf24)";
  return "var(--text-0, currentColor)";
}
function spamColor(score: number): string {
  if (score >= 30) return "var(--neg, #f87171)";
  if (score >= 10) return "var(--warn, #fbbf24)";
  return "var(--pos, #36d399)";
}

export function BacklinksView({
  magnetClientId,
  meta,
  scopeLabel,
}: {
  magnetClientId: number | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const cacheKey = magnetClientId != null ? `backlinks:${magnetClientId}` : null;
  const { data, error, pending, refresh } = useOnDemandData<BacklinksResult>(
    cacheKey,
    (refresh) => getBacklinks(magnetClientId as number, { refresh })
  );

  const notConfigured = (reason: string) => {
    const msg =
      reason === "no-key"
        ? "DataForSEO not configured — set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to enable Backlinks."
        : reason === "no-website"
          ? "No website on file for this client — add one to analyze backlinks."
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
        caveat="Off-page authority via DataForSEO · rank 0–1000"
      />

      {pending && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Analyzing backlink profile…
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
          {/* Domain authority — hero. */}
          <div className="analytics-subcard flex flex-col items-center gap-6 rounded-2xl p-6 sm:flex-row sm:gap-9">
            <ScoreGauge
              value={data.rank}
              max={1000}
              label="Domain rank"
              display={fmtNum(data.rank)}
              color={rankColor(data.rank)}
              size={168}
              stroke={11}
            />
            <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <span className="text-[16px] font-semibold text-foreground">
                  Domain authority
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide"
                  style={{
                    color: rankColor(data.rank),
                    background: `color-mix(in oklab, ${rankColor(data.rank)} 15%, transparent)`,
                  }}
                >
                  {data.rank >= 400 ? "STRONG" : data.rank >= 150 ? "MODERATE" : "BUILDING"}
                </span>
              </div>
              <p
                className="break-all text-[12px] text-muted-foreground"
                style={{ fontFamily: "var(--font-geist-mono, monospace)" }}
              >
                {data.target}
              </p>
              <p className="mx-auto max-w-[52ch] text-[12.5px] leading-relaxed text-muted-foreground sm:mx-0">
                DataForSEO domain rank (0–1000) — a proxy for off-page authority.
                More high-quality referring domains lift it; toxic links drag it down.
              </p>
            </div>
          </div>

          {/* Insight — turn the numbers into a read + a next step. */}
          {(() => {
            const dofollowPct =
              data.referringDomains > 0
                ? Math.round((data.dofollowDomains / data.referringDomains) * 100)
                : 0;
            const spamHigh = data.spamScore >= 30;
            const tone = spamHigh
              ? "warn"
              : data.rank >= 400
                ? "good"
                : data.rank >= 150
                  ? "info"
                  : "warn";
            const title =
              data.rank >= 400
                ? "Strong off-page authority"
                : data.rank >= 150
                  ? "Moderate authority"
                  : "Authority still building";
            return (
              <InsightBanner tone={tone} title={title}>
                {fmtNum(data.referringDomains)} referring domains ({dofollowPct}%
                dofollow)
                {spamHigh
                  ? `, but a spam score of ${data.spamScore} is elevated — audit and disavow toxic links. `
                  : ` with a healthy spam score of ${data.spamScore}. `}
                {data.brokenBacklinks > 0
                  ? `${fmtNum(data.brokenBacklinks)} broken backlinks are worth reclaiming. `
                  : ""}
                {data.rank < 400
                  ? "Earn links from more high-authority, relevant sites to lift the rank."
                  : "Keep earning quality links to defend this position."}
              </InsightBanner>
            );
          })()}

          {/* KPI row. */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <Tile
              label="Referring domains"
              value={fmtNum(data.referringDomains)}
              sub={`${fmtNum(data.referringMainDomains)} main domains`}
            />
            <Tile
              label="Total backlinks"
              value={fmtNum(data.backlinks)}
              sub={`${fmtNum(data.brokenBacklinks)} broken`}
            />
            <Tile
              label="Spam score"
              value={`${data.spamScore}`}
              sub="0–100 · lower is better"
              color={spamColor(data.spamScore)}
            />
          </div>

          {data.referringDomains > 0 && (
            <div className="analytics-subcard rounded-xl p-4">
              <div className="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Dofollow {fmtNum(data.dofollowDomains)}</span>
                <span>Nofollow {fmtNum(data.nofollowDomains)}</span>
              </div>
              <ProgressBar
                value={data.dofollowDomains}
                max={data.referringDomains}
                color="var(--pos, #36d399)"
              />
            </div>
          )}

          <TableCard title="Top referring domains">
            {data.topReferring.length === 0 ? (
              <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                No referring domains returned.
              </div>
            ) : (
              <DataTable>
                <thead>
                  <tr>
                    <Th>Domain</Th>
                    <Th align="right">Their rank</Th>
                    <Th align="right">Links</Th>
                    <Th align="right">Spam</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.topReferring.map((d, i) => (
                    <tr key={i}>
                      <Td>
                        <span
                          style={{
                            color: "var(--text-0, currentColor)",
                            fontFamily: "var(--font-geist-mono, monospace)",
                            fontSize: 12,
                          }}
                        >
                          {d.domain}
                        </span>
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(d.rank)}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(d.backlinks)}
                      </Td>
                      <Td align="right" mono>
                        <span
                          className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                          style={{
                            color: spamColor(d.spamScore),
                            background: `color-mix(in oklab, ${spamColor(d.spamScore)} 15%, transparent)`,
                          }}
                        >
                          {d.spamScore}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </TableCard>
        </>
      )}
    </div>
  );
}
