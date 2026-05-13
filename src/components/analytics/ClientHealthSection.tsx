import Link from "next/link";
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  ExternalLink,
  Gauge,
  HelpCircle,
  Minus,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  ClientHealth,
  ClientHealthRow,
  ClientTier,
  TierDistribution,
} from "@/lib/magnet/analysis-types";

// ── Tier display config ──────────────────────────────────────────────────────

const TIER_META: Record<
  ClientTier,
  {
    label: string;
    short: string;
    icon: React.ComponentType<{ className?: string }>;
    bar: string; // bg color for distribution bar
    chip: string; // tier chip on row
    iconClass: string;
  }
> = {
  star: {
    label: "Star clients",
    short: "Star",
    icon: Sparkles,
    bar: "bg-amber-400",
    chip: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/30",
    iconClass: "text-amber-500",
  },
  growing: {
    label: "Growing",
    short: "Growing",
    icon: TrendingUp,
    bar: "bg-emerald-500",
    chip: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/30",
    iconClass: "text-emerald-500",
  },
  stable: {
    label: "Stable",
    short: "Stable",
    icon: Minus,
    bar: "bg-sky-500/70",
    chip: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
    iconClass: "text-sky-500",
  },
  "at-risk": {
    label: "At risk",
    short: "At risk",
    icon: AlertTriangle,
    bar: "bg-amber-600/80",
    chip: "bg-amber-600/12 text-amber-700 dark:text-amber-300 ring-amber-600/30",
    iconClass: "text-amber-600",
  },
  critical: {
    label: "Critical",
    short: "Critical",
    icon: AlertOctagon,
    bar: "bg-rose-500",
    chip: "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/30",
    iconClass: "text-rose-500",
  },
  "tracking-issue": {
    label: "Likely tracking issue",
    short: "Tracking",
    icon: HelpCircle,
    bar: "bg-violet-500/70",
    chip: "bg-violet-500/12 text-violet-600 dark:text-violet-300 ring-violet-500/25",
    iconClass: "text-violet-500",
  },
  "no-data": {
    label: "No data",
    short: "No data",
    icon: HelpCircle,
    bar: "bg-muted-foreground/30",
    chip: "bg-muted/60 text-muted-foreground ring-border/40",
    iconClass: "text-muted-foreground",
  },
};

const TIER_ORDER: ClientTier[] = [
  "star",
  "growing",
  "stable",
  "at-risk",
  "critical",
  "tracking-issue",
  "no-data",
];

// ── Distribution bar ─────────────────────────────────────────────────────────

function TierDistributionBar({
  distribution,
  total,
}: {
  distribution: TierDistribution;
  total: number;
}) {
  if (total === 0) return null;
  return (
    <div className="space-y-2.5">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full ring-1 ring-inset ring-border/40 bg-muted/30">
        {TIER_ORDER.map((t) => {
          const count = distribution[t];
          if (count === 0) return null;
          const pct = (count / total) * 100;
          const meta = TIER_META[t];
          return (
            <div
              key={t}
              className={cn("h-full transition-all", meta.bar)}
              style={{ width: `${pct}%` }}
              title={`${meta.label}: ${count}`}
            />
          );
        })}
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {TIER_ORDER.map((t) => {
          const count = distribution[t];
          const meta = TIER_META[t];
          const Icon = meta.icon;
          return (
            <div
              key={t}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2 py-1.5 ring-1 ring-inset",
                count > 0 ? "ring-border/40 dark:ring-foreground/[0.05]" : "ring-border/30 dark:ring-foreground/[0.04] opacity-60"
              )}
            >
              <Icon className={cn("h-3.5 w-3.5 shrink-0", meta.iconClass)} />
              <div className="min-w-0 leading-tight">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium truncate">
                  {meta.short}
                </p>
                <p className="text-[14px] font-bold tabular-nums">{count}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Sub-score chip ───────────────────────────────────────────────────────────

function SubScoreChip({
  label,
  value,
}: {
  label: string;
  value: number | null;
}) {
  if (value == null) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-[1px] text-[10px] font-medium tabular-nums ring-1 ring-inset bg-muted/40 text-muted-foreground ring-border/30"
        title={`${label}: not enough volume to score`}
      >
        {label} <span className="opacity-60">—</span>
      </span>
    );
  }
  // Group averages come back as floats — round once for display.
  const display = Math.round(value);
  const positive = display > 5;
  const negative = display < -5;
  const tone = positive
    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
    : negative
      ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/25"
      : "bg-muted/60 text-muted-foreground ring-border/40";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md px-1.5 py-[1px] text-[10px] font-medium tabular-nums ring-1 ring-inset",
        tone
      )}
      title={`${label}: ${display > 0 ? "+" : ""}${display}`}
    >
      {label} <span className="font-bold">{display > 0 ? "+" : ""}{display}</span>
    </span>
  );
}

// ── Health row ───────────────────────────────────────────────────────────────

function HealthRow({ row }: { row: ClientHealthRow }) {
  const meta = TIER_META[row.tier];
  const Icon = meta.icon;
  const scoreTone =
    row.score >= 70
      ? "text-emerald-600 dark:text-emerald-300"
      : row.score >= 58
        ? "text-emerald-500/90"
        : row.score >= 42
          ? "text-foreground/80"
          : row.score >= 30
            ? "text-amber-600 dark:text-amber-300"
            : "text-rose-600 dark:text-rose-300";

  // Each row reads as a card via shared td chrome — first/last cells get the
  // rounded corners + outer border, middle cells share top/bottom edges. With
  // `border-spacing-y-2` on the parent <table>, rows get 8px gaps between them.
  const cellBase =
    "px-2.5 py-2.5 align-middle bg-gradient-to-b from-[oklch(1_0_0_/_0.08)] to-[oklch(1_0_0_/_0.04)] border-y border-[oklch(220_0.005_220_/_0.16)] transition-colors group-hover:from-[oklch(1_0_0_/_0.12)] group-hover:to-[oklch(1_0_0_/_0.06)]";

  return (
    <tr className="group">
      <td className={cn(cellBase, "rounded-l-xl border-l")}>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset w-fit",
            meta.chip
          )}
        >
          <Icon className="h-3 w-3" />
          {meta.short}
        </span>
      </td>
      <td className={cellBase}>
        <div className="min-w-0 max-w-[280px]">
          {row.projectId ? (
            <Link
              href={`/projects/${row.projectId}`}
              className="text-[13px] font-semibold truncate hover:text-primary transition-colors inline-flex items-center gap-1 max-w-full"
            >
              <span className="truncate">{row.businessName}</span>
              <ExternalLink className="h-3 w-3 opacity-50 shrink-0" />
            </Link>
          ) : (
            <span className="text-[13px] font-semibold truncate inline-block max-w-full">
              {row.businessName}
            </span>
          )}
          {row.hint && (
            <p className="text-[10.5px] text-muted-foreground mt-0.5 leading-snug">
              {row.hint}
            </p>
          )}
        </div>
      </td>
      <td className={cellBase}>
        <div className="flex items-baseline gap-1">
          <span className={cn("text-[18px] font-bold tabular-nums", scoreTone)}>
            {row.score}
          </span>
          <span className="text-[10px] text-muted-foreground">/100</span>
        </div>
      </td>
      <td className={cn(cellBase, "rounded-r-xl border-r")}>
        <div className="flex flex-wrap gap-1">
          <SubScoreChip label="Rank" value={row.subScores.rank} />
          <SubScoreChip label="Traffic" value={row.subScores.traffic} />
          <SubScoreChip label="Leads" value={row.subScores.leads} />
          <SubScoreChip label="Ads" value={row.subScores.ads} />
        </div>
      </td>
    </tr>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

export function ClientHealthSection({
  health,
  windowLabel,
}: {
  health: ClientHealth;
  windowLabel: string;
}) {
  const portfolio = health.portfolioScore;
  const portfolioTone =
    portfolio == null
      ? "text-muted-foreground"
      : portfolio >= 65
        ? "text-emerald-600 dark:text-emerald-300"
        : portfolio >= 45
          ? "text-foreground/85"
          : "text-rose-600 dark:text-rose-300";

  return (
    <AnalyticsCard accent="primary" variant="container">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0 bg-primary/12 text-primary ring-primary/25">
            <Gauge className="h-[17px] w-[17px]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="text-[15px] font-semibold tracking-tight">
                Client Health Score
              </h3>
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="How the score is computed"
                      className="inline-flex items-center justify-center h-4 w-4 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                    >
                      <HelpCircle className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    side="right"
                    align="start"
                    className="max-w-[380px] p-3.5 text-[12px] leading-snug space-y-2 text-background"
                  >
                    <p className="font-semibold text-[12.5px] text-background">
                      How this score is computed
                    </p>
                    <p className="text-background/75">
                      An <span className="font-semibold text-background">SEO-weighted</span>{" "}
                      0–100 score where{" "}
                      <span className="font-semibold text-background">50 = no change</span>{" "}
                      vs the prior equal-length period. Rolled up from four sub-scores:
                    </p>
                    <ul className="space-y-1.5 text-background/75">
                      <li>
                        <span className="font-semibold text-background">Rank (35%)</span> —
                        is the client&rsquo;s SEO actually ranking better?
                        <span className="block pl-3 text-background/60 text-[11px]">
                          GSC avg position (lower ={" "}
                          <span className="font-semibold text-emerald-500">better</span>) +
                          GSC impressions trend.
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold text-background">Traffic (30%)</span> —
                        are more people visiting?
                        <span className="block pl-3 text-background/60 text-[11px]">
                          GSC organic clicks + GA total users.
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold text-background">Leads (25%)</span> —
                        are visits becoming leads?
                        <span className="block pl-3 text-background/60 text-[11px]">
                          LSA leads + Google Ads conversions + Google Ads phone calls.
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold text-background">Ads (10%)</span> —
                        are paid campaigns getting more efficient?
                        <span className="block pl-3 text-background/60 text-[11px]">
                          Google Ads conv rate + interactions + clicks.
                        </span>
                      </li>
                    </ul>
                    <p className="text-background/75">
                      Sub-scores capped at ±100% to avoid tiny-volume noise. Each
                      metric has a volume floor (100 impressions, 25 GSC clicks, 50
                      GA users, 3 leads, etc.). Missing metrics are excluded and
                      remaining weights are renormalized — so a client without
                      Google Ads or LSA isn&rsquo;t penalized.
                    </p>
                    <div className="pt-2 border-t border-background/20">
                      <p className="font-semibold text-background mb-1">Tier rules</p>
                      <ul className="space-y-0.5 text-background/75">
                        <li>⭐ Star — score ≥ 70 (climbing across SEO signals)</li>
                        <li>📈 Growing — 58–69</li>
                        <li>➖ Stable — 42–57</li>
                        <li>⚠️ At risk — 30–41</li>
                        <li>🚨 Critical — &lt; 30 (or any 50%+ drop in Rank / Traffic)</li>
                        <li>❓ Tracking issue — strong organic surface but 0 logged conversions</li>
                      </ul>
                    </div>
                    <p className="text-[10.5px] text-background/60 pt-2 border-t border-background/20 italic">
                      Portfolio score is the average across rated clients
                      (tracking-issue & no-data clients excluded).
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Composite trajectory across leads, CPL, organic & engagement · {windowLabel.toLowerCase()}
            </p>
          </div>
        </div>
        {portfolio != null && (
          <div className="flex items-center gap-2.5 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] px-3 py-2">
            <Check className={cn("h-4 w-4", portfolioTone)} />
            <div className="min-w-0">
              <p className="text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground font-medium">
                Portfolio
              </p>
              <p className="flex items-baseline gap-1">
                <span className={cn("text-[18px] font-bold tabular-nums", portfolioTone)}>
                  {portfolio}
                </span>
                <span className="text-[10px] text-muted-foreground">/100</span>
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Tier distribution bar + counts */}
      <div className="mb-5">
        <TierDistributionBar
          distribution={health.distribution}
          total={health.clientsEvaluated}
        />
      </div>

      {/* Client list — each row a separated analytics-subcard */}
      {health.rows.length === 0 ? (
        <p className="text-[12px] text-muted-foreground py-6 text-center">
          No clients to score.
        </p>
      ) : (
        <div className="overflow-auto max-h-[480px]">
          <table className="w-full border-separate border-spacing-x-0 border-spacing-y-2 text-[12.5px]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="px-2.5 py-2 text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-bold text-left w-[110px] bg-gradient-to-b from-[oklch(1_0_0_/_0.07)] to-[oklch(1_0_0_/_0.03)] backdrop-blur-md border-b border-border/40">
                  Tier
                </th>
                <th className="px-2.5 py-2 text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-bold text-left bg-gradient-to-b from-[oklch(1_0_0_/_0.07)] to-[oklch(1_0_0_/_0.03)] backdrop-blur-md border-b border-border/40">
                  Client
                </th>
                <th className="px-2.5 py-2 text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-bold text-left w-[90px] bg-gradient-to-b from-[oklch(1_0_0_/_0.07)] to-[oklch(1_0_0_/_0.03)] backdrop-blur-md border-b border-border/40">
                  Score
                </th>
                <th className="px-2.5 py-2 text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-bold text-left bg-gradient-to-b from-[oklch(1_0_0_/_0.07)] to-[oklch(1_0_0_/_0.03)] backdrop-blur-md border-b border-border/40">
                  Sub-scores
                </th>
              </tr>
            </thead>
            <tbody>
              {health.rows.map((r) => (
                <HealthRow key={r.magnetClientId} row={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-muted-foreground">
        <span className="font-medium uppercase tracking-wide">Score weights:</span>
        <span>Rank 35%</span>
        <span>Traffic 30%</span>
        <span>Leads 25%</span>
        <span>Ads 10%</span>
        <span className="opacity-70">· SEO-weighted · Missing metrics renormalized.</span>
      </div>
    </AnalyticsCard>
  );
}
