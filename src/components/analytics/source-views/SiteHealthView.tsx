"use client";

// Site Health (Core Web Vitals via PageSpeed). Single-client, client-side
// on-demand fetch (PageSpeed is slow). Shows the CrUX pass/fail assessment, the
// Lighthouse performance score, and LCP/INP/CLS tiles.

import { useState } from "react";
import { Loader2, ExternalLink, Smartphone, Monitor, Zap, AlertTriangle } from "lucide-react";
import { getSiteHealth } from "@/actions/analytics";
import { cn } from "@/lib/utils";
import { SourceHeader } from "../SourceHeader";
import { SnapshotControls } from "../SnapshotControls";
import { useOnDemandData } from "../use-ondemand-data";
import { InsightBanner } from "../InsightBanner";
import { ScoreGauge } from "../charts";
import type { SourceMeta } from "../source-registry";
import type {
  CwvCategory,
  PsiStrategy,
  SiteHealthResult,
} from "@/lib/pagespeed/types";

const CAT_TONE: Record<CwvCategory, { color: string; label: string }> = {
  good: { color: "var(--pos, #36d399)", label: "Good" },
  ni: { color: "var(--warn, #fbbf24)", label: "Needs work" },
  poor: { color: "var(--neg, #f87171)", label: "Poor" },
  none: { color: "var(--text-3, #64748b)", label: "—" },
};

function scoreCategory(score: number | null): CwvCategory {
  if (score == null) return "none";
  if (score >= 90) return "good";
  if (score >= 50) return "ni";
  return "poor";
}

const BADGE_LABEL: Record<CwvCategory, string> = {
  good: "GOOD",
  ni: "NEEDS WORK",
  poor: "POOR",
  none: "—",
};

function StatusBadge({ category }: { category: CwvCategory }) {
  const color = CAT_TONE[category].color;
  return (
    <span
      className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide"
      style={{
        color: category === "poor" ? "#fff" : "#0a0e14",
        background: color,
      }}
    >
      {BADGE_LABEL[category]}
    </span>
  );
}

function fmtBytes(b: number | null): string {
  if (b == null) return "—";
  if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}
function fmtLoad(ms: number | null): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

// Health category for a "lower is better" lab stat.
function statCategory(
  value: number | null,
  goodMax: number,
  niMax: number
): CwvCategory {
  if (value == null) return "none";
  return value <= goodMax ? "good" : value <= niMax ? "ni" : "poor";
}

function StatKpi({
  label,
  value,
  category,
}: {
  label: string;
  value: string;
  category: CwvCategory;
}) {
  return (
    <div className="analytics-subcard rounded-xl p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <StatusBadge category={category} />
      </div>
      <div
        className="mt-2.5 text-[26px] font-semibold leading-none tabular-nums"
        style={{ color: CAT_TONE[category].color }}
      >
        {value}
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  category,
}: {
  label: string;
  value: string;
  category: CwvCategory;
}) {
  return (
    <div className="analytics-subcard rounded-xl p-4 transition-colors hover:border-border">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium text-foreground/75">{label}</span>
        <StatusBadge category={category} />
      </div>
      <div
        className="mt-2.5 text-[26px] font-semibold leading-none tabular-nums"
        style={{ color: CAT_TONE[category].color }}
      >
        {value}
      </div>
    </div>
  );
}

export function SiteHealthView({
  magnetClientId,
  meta,
  scopeLabel,
}: {
  magnetClientId: number | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const [strategy, setStrategy] = useState<PsiStrategy>("mobile");
  const cacheKey =
    magnetClientId != null ? `site-health:${magnetClientId}:${strategy}` : null;
  const { data, error, pending, refresh } = useOnDemandData<SiteHealthResult>(
    cacheKey,
    (refresh) => getSiteHealth(magnetClientId as number, strategy, { refresh })
  );

  const notConfiguredNote = (reason: string) => {
    const msg =
      reason === "env-missing"
        ? "PageSpeed not configured — set PAGESPEED_API_KEY to enable Site Health."
        : reason === "no-website"
          ? "No website on file for this client — add one to run a Site Health check."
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

      {/* Strategy toggle — mobile (ranking-relevant) vs desktop. Switching
          refetches; results are cached 12h per (site, strategy). */}
      <div className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-0.5">
        {(["mobile", "desktop"] as const).map((s) => {
          const Icon = s === "mobile" ? Smartphone : Monitor;
          const active = strategy === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStrategy(s)}
              disabled={pending}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors disabled:opacity-60",
                active
                  ? "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {s}
            </button>
          );
        })}
      </div>

      <SnapshotControls
        fetchedAt={data?.configured ? data.fetchedAt : null}
        pending={pending}
        onRefresh={refresh}
        caveat={`${strategy === "mobile" ? "Mobile" : "Desktop"} · Core Web Vitals via PageSpeed`}
      />

      {pending && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Running PageSpeed ({strategy})… this can take ~10–20s.
        </div>
      )}

      {error && !pending && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {!pending && data && !data.configured && notConfiguredNote(data.reason)}

      {!pending && data && data.configured && (
        <>
          {/* Performance overview — big ring + verdict + report link. */}
          <div className="analytics-subcard rounded-2xl p-6">
            <div className="mb-5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              Performance overview
            </div>
            <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-9">
              <ScoreGauge
                value={data.performanceScore ?? 0}
                max={100}
                label="Performance"
                display={data.performanceScore == null ? "—" : String(data.performanceScore)}
                color={CAT_TONE[scoreCategory(data.performanceScore)].color}
                size={176}
                stroke={11}
              />
              <div className="flex-1 space-y-3 text-center sm:text-left">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <span className="text-[16px] font-semibold text-foreground">
                    Core Web Vitals
                  </span>
                  <StatusBadge category={data.overallCwv} />
                  {!data.hasFieldData && (
                    <span className="text-[11px] text-muted-foreground">lab estimate</span>
                  )}
                </div>
                <p className="mx-auto max-w-[54ch] text-[12.5px] leading-relaxed text-muted-foreground sm:mx-0">
                  {data.hasFieldData
                    ? "Averaged from real-user (CrUX) field data for this domain."
                    : "Lab estimate — the site lacks enough real-user data for field metrics."}{" "}
                  Core Web Vitals are a confirmed Google ranking factor: LCP measures
                  loading, INP responsiveness, CLS visual stability.
                </p>
                <a
                  href={`https://pagespeed.web.dev/analysis?url=${encodeURIComponent(data.url)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-primary hover:underline"
                >
                  View full PageSpeed report
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>

          {(() => {
            const perf = data.performanceScore;
            const tone =
              perf == null ? "info" : perf >= 90 ? "good" : perf >= 50 ? "warn" : "bad";
            const title =
              perf == null
                ? "Site health"
                : perf >= 90
                  ? "Fast site"
                  : perf >= 50
                    ? "Needs improvement"
                    : "Slow — losing ranking headroom";
            const topOpp = data.opportunities[0];
            return (
              <InsightBanner tone={tone} title={title}>
                Performance {perf ?? "—"}/100 on {strategy}.{" "}
                {topOpp
                  ? `Biggest win: "${topOpp.title}" (${topOpp.display}). `
                  : ""}
                Core Web Vitals are a confirmed Google ranking factor —{" "}
                {perf != null && perf < 90
                  ? "the opportunities below are where to start."
                  : "keep it fast to hold the advantage."}
              </InsightBanner>
            );
          })()}

          {/* Core Web Vitals + page-weight metrics — one group under one header. */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-foreground">
                Core Web Vitals
              </h3>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                {(["good", "ni", "poor"] as const).map((c) => (
                  <span key={c} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: CAT_TONE[c].color }} />
                    {CAT_TONE[c].label}
                  </span>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {data.metrics.map((m) => (
                <MetricCard
                  key={m.key}
                  label={m.label}
                  value={m.display}
                  category={m.category}
                />
              ))}
              <StatKpi
                label="Load time"
                value={fmtLoad(data.loadTimeMs)}
                category={statCategory(data.loadTimeMs, 3800, 7300)}
              />
              <StatKpi
                label="Page size"
                value={fmtBytes(data.pageSizeBytes)}
                category={statCategory(data.pageSizeBytes, 1_500_000, 4_000_000)}
              />
              <StatKpi
                label="Requests"
                value={data.requestCount == null ? "—" : String(data.requestCount)}
                category={statCategory(data.requestCount, 50, 100)}
              />
            </div>
          </div>

          {/* Opportunities — actionable fixes with estimated savings. */}
          {data.opportunities.length > 0 && (
            <div>
              <div className="mb-3 flex items-center gap-2">
                <Zap className="h-4 w-4 text-amber-400" />
                <h3 className="text-[15px] font-semibold text-foreground">Opportunities</h3>
                <span className="text-[12px] text-muted-foreground">
                  {data.opportunities.length} to improve speed
                </span>
              </div>
              <div className="analytics-subcard divide-y divide-border/40 rounded-2xl">
                {data.opportunities.map((o) => (
                  <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0 truncate text-[13px] text-foreground/85">
                      {o.title}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
                      style={{
                        color: "var(--warn, #fbbf24)",
                        background: "color-mix(in oklab, var(--warn, #fbbf24) 14%, transparent)",
                      }}
                    >
                      {o.display}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Diagnostics — failing checks worth a look. */}
          {data.diagnostics.length > 0 && (
            <div>
              <div className="mb-3 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                <h3 className="text-[15px] font-semibold text-foreground">Diagnostics</h3>
              </div>
              <div className="analytics-subcard divide-y divide-border/40 rounded-2xl">
                {data.diagnostics.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0 truncate text-[13px] text-foreground/85">
                      {d.title}
                    </span>
                    <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
                      {d.display}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
