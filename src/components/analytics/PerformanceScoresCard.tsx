"use client";

// Performance scores — 3 portfolio-level pillars derived from per-client
// sub-scores. Skipped "Brand" from the reference design because we don't
// have a brand signal in the magnet schema yet.
//
// Math: average each sub-score across all rated clients (ignoring nulls).
//   • SEO health = mean of (rank + traffic) / 2
//   • Paid health = mean of `ads`
//   • Pipeline = mean of `leads`
//
// Each sub-score is in −100..+100 range. We render it as a bar centered at
// 0 (mid) with a delta pill showing the net move.

import { AnalyticsCard } from "./AnalyticsCard";
import type { ClientHealth, ClientHealthRow } from "@/lib/analytics/analysis-types";

type PillarKey = "seo" | "paid" | "pipeline" | "brand";

const PILLAR_LABELS: Record<PillarKey, string> = {
  seo: "SEO health",
  paid: "Paid health",
  pipeline: "Pipeline",
  brand: "Brand",
};

const PILLAR_HINTS: Record<PillarKey, string> = {
  seo: "GSC rank + traffic, averaged across rated clients",
  paid: "Google Ads efficiency, averaged across rated clients",
  pipeline: "LSA + paid conversion outputs",
  // Brand signal isn't in the magnet schema yet — render the row with the
  // chrome the design calls for so the section reads as 4 pillars instead
  // of 3, and surface that the metric is pending.
  brand: "Branded-search & social signal — wiring in progress",
};

const PILLAR_COLORS: Record<PillarKey, string> = {
  seo: "var(--c-organic, #36d399)",
  paid: "var(--c-spend, #d1b46f)",
  pipeline: "var(--accent, #18cfe3)",
  brand: "var(--c-calls, #b794f6)",
};

/** Mean of a list ignoring nulls. Returns null if no values. */
function mean(values: (number | null)[]): number | null {
  const xs = values.filter((v): v is number => v != null);
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Per-client SEO = average of rank + traffic (if both null, null). */
function rowSeo(row: ClientHealthRow): number | null {
  const xs = [row.subScores.rank, row.subScores.traffic].filter(
    (v): v is number => v != null
  );
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function PerformanceScoresCard({
  health,
}: {
  health: ClientHealth;
}) {
  // Drop unrated rows so they don't drag the mean toward 0.
  const rated = health.rows.filter(
    (r) => r.tier !== "no-data" && r.tier !== "tracking-issue"
  );
  const seoSub = mean(rated.map(rowSeo));
  const paidSub = mean(rated.map((r) => r.subScores.ads));
  const pipelineSub = mean(rated.map((r) => r.subScores.leads));

  const pillars: { key: PillarKey; subScore: number | null }[] = [
    { key: "seo", subScore: seoSub },
    { key: "paid", subScore: paidSub },
    { key: "pipeline", subScore: pipelineSub },
    // Brand pillar — no data signal yet, renders the row in the
    // "pending" state. Listed last so the section reads as 4 pillars
    // and matches the reference layout exactly.
    { key: "brand", subScore: null },
  ];

  return (
    <AnalyticsCard variant="container" className="!p-0 h-full flex flex-col">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border/40">
        <h3
          className="text-[13px] font-semibold uppercase tracking-[0.06em]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          Performance scores
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground whitespace-nowrap">
          vs prior period
        </span>
      </div>
      <div className="flex flex-col gap-5 px-5 py-4 flex-1">
        {pillars.map(({ key, subScore }) => (
          <PillarRow
            key={key}
            label={PILLAR_LABELS[key]}
            hint={PILLAR_HINTS[key]}
            subScore={subScore}
            color={PILLAR_COLORS[key]}
          />
        ))}
      </div>
    </AnalyticsCard>
  );
}

/** Maps a -100..+100 subScore to:
 *    • score (0..100, left-anchored bar fill)  = round(50 + sub/2)
 *    • delta (-100..+100, pill)                = round(sub) */
function PillarRow({
  label,
  hint,
  subScore,
  color,
}: {
  label: string;
  hint: string;
  subScore: number | null;
  color: string;
}) {
  const score =
    subScore == null
      ? null
      : Math.max(0, Math.min(100, Math.round(50 + subScore / 2)));
  const delta = subScore == null ? null : Math.round(subScore);
  const barPct = score == null ? 0 : score;
  const pillTone =
    delta == null
      ? "pill-neutral"
      : delta > 0
        ? "pill-pos"
        : delta < 0
          ? "pill-neg"
          : "pill-neutral";

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <span
          className="text-[13px] font-medium"
          style={{ color: "var(--text-0, currentColor)" }}
        >
          {label}
        </span>
        <div className="flex items-baseline gap-2">
          {score != null ? (
            <>
              <span
                className="text-[18px] font-semibold tabular-nums leading-none"
                style={{ color: "var(--text-0, currentColor)" }}
              >
                {score}
              </span>
              <span
                className="text-[11px]"
                style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
              >
                / 100
              </span>
              {delta != null && delta !== 0 && (
                <span className={`pill ${pillTone} ml-1`}>
                  {delta > 0 ? "↑" : "↓"} {Math.abs(delta)}
                </span>
              )}
              {delta === 0 && <span className="pill pill-neutral ml-1">— 0</span>}
            </>
          ) : (
            <span className="pill pill-neutral">Pending</span>
          )}
        </div>
      </div>
      <div className="relative h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
        <div
          className="rounded-full transition-[width] duration-500"
          style={{
            height: "100%",
            width: `${barPct}%`,
            background: `linear-gradient(90deg, ${color}, color-mix(in oklab, ${color} 45%, transparent))`,
          }}
        />
      </div>
      <p
        className="text-[11.5px] mt-1.5"
        style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
      >
        {hint}
      </p>
    </div>
  );
}
