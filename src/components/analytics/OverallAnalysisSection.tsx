import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Lightbulb,
  MessageSquare,
  Minus,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { SectionHeader } from "./primitives";
import { cn } from "@/lib/utils";
import type {
  ClientMovementRow,
  HealthGroup,
  NarrativeBullet,
  OverallAnalysis,
} from "@/lib/magnet/analysis-types";

const GROUP_LABEL: Record<HealthGroup, string> = {
  rank: "Rank",
  traffic: "Traffic",
  leads: "Leads",
  ads: "Ads",
};

const GROUP_HINT: Record<HealthGroup, string> = {
  rank: "GSC position + impressions",
  traffic: "GSC clicks + GA users",
  leads: "LSA + Google Ads conversions",
  ads: "Google Ads efficiency",
};

function MovementRow({
  row,
  rank,
  variant,
}: {
  row: ClientMovementRow;
  rank: number;
  variant: "winner" | "loser";
}) {
  if (!row.headline) return null;
  const h = row.headline;
  const positive = h.value > 0;
  const chipClass = variant === "winner"
    ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
    : "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25";
  const scoreTone =
    variant === "winner"
      ? "text-emerald-600 dark:text-emerald-300"
      : "text-rose-600 dark:text-rose-300";

  return (
    <li className="analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] flex items-center gap-3 px-3.5 py-3 transition-colors hover:border-border dark:hover:border-foreground/[0.18]">
      <span className="text-[10.5px] font-semibold tabular-nums text-muted-foreground w-4 shrink-0">
        {rank}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          {row.projectId ? (
            <Link
              href={`/projects/${row.projectId}`}
              className="text-[13px] font-semibold truncate hover:text-primary transition-colors inline-flex items-center gap-1"
            >
              {row.businessName}
              <ExternalLink className="h-3 w-3 opacity-50 shrink-0" />
            </Link>
          ) : (
            <span className="text-[13px] font-semibold truncate">{row.businessName}</span>
          )}
          {!row.projectId && (
            <span className="text-[9.5px] uppercase tracking-wide rounded-full px-1.5 py-[1px] bg-amber-500/10 text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/20 shrink-0">
              Not linked
            </span>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground leading-tight mt-0.5 tabular-nums">
          {GROUP_LABEL[h.group]} drove the move
          <span className="opacity-70"> · {GROUP_HINT[h.group]}</span>
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ring-1 ring-inset",
            chipClass
          )}
        >
          {positive ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
          {GROUP_LABEL[h.group]} {h.value > 0 ? "+" : ""}{h.value}
        </span>
        <span className={cn("text-[13px] font-bold tabular-nums", scoreTone)}>
          {row.score}
        </span>
      </div>
    </li>
  );
}

function MovementList({
  rows,
  variant,
}: {
  rows: ClientMovementRow[];
  variant: "winner" | "loser";
}) {
  if (rows.length === 0) {
    return (
      <p className="text-[12px] text-muted-foreground py-6 text-center">
        {variant === "winner"
          ? "No clients climbing yet — check back after more data lands."
          : "No clients in decline. Everyone's holding steady or growing."}
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {rows.map((r, i) => (
        <MovementRow key={r.magnetClientId} row={r} rank={i + 1} variant={variant} />
      ))}
    </ul>
  );
}

function NarrativeRow({ bullet }: { bullet: NarrativeBullet }) {
  const toneClass =
    bullet.tone === "positive"
      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 ring-emerald-500/20"
      : bullet.tone === "negative"
        ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/20"
        : "bg-muted/60 text-muted-foreground ring-border/40";
  const Icon =
    bullet.tone === "positive"
      ? ArrowUp
      : bullet.tone === "negative"
        ? ArrowDown
        : bullet.label === "Avg rank"
          ? Minus
          : MessageSquare;
  return (
    <li className="flex items-start gap-3 py-2">
      <span
        className={cn(
          "shrink-0 inline-flex items-center justify-center rounded-full h-5 w-5 ring-1 ring-inset",
          toneClass
        )}
      >
        <Icon className="h-3 w-3" />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
          {bullet.label}
        </p>
        <p className="text-[12.5px] text-foreground/90 leading-snug mt-0.5">
          {bullet.text}
        </p>
      </div>
    </li>
  );
}

export function OverallAnalysisSection({
  analysis,
  windowLabel,
}: {
  analysis: OverallAnalysis;
  windowLabel: string;
}) {
  return (
    <AnalyticsCard variant="container">
      <SectionHeader
        icon={Sparkles}
        title="Overall analysis"
        subtitle={`SEO-weighted period-over-period · ${analysis.clientsEvaluated} active client${analysis.clientsEvaluated === 1 ? "" : "s"} · ${windowLabel.toLowerCase()}`}
      />

      {analysis.bullets.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center gap-2 mb-2.5">
            <Lightbulb className="h-3.5 w-3.5 text-primary" />
            <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
              Headline read
            </p>
          </div>
          <ul className="divide-y divide-border/30">
            {analysis.bullets.map((b, i) => (
              <NarrativeRow key={i} bullet={b} />
            ))}
          </ul>
        </div>
      )}

      {/* Hairline divider before the two columns — extends to card edges */}
      <div className="-mx-4 md:-mx-5 mb-5 h-px bg-gradient-to-r from-transparent via-border/60 to-transparent" />

      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2 items-start lg:divide-x lg:divide-border/40">
        <div className="lg:pr-8">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/25">
              <TrendingUp className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-[13.5px] font-semibold tracking-tight">Top winners</h4>
              <p className="text-[10.5px] text-muted-foreground mt-0.5">
                Highest SEO health scores · top {analysis.winners.length || 5}
              </p>
            </div>
          </div>
          <MovementList rows={analysis.winners} variant="winner" />
        </div>

        <div className="lg:pl-8">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-1 ring-inset ring-rose-500/25">
              <AlertTriangle className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-[13.5px] font-semibold tracking-tight">Needs attention</h4>
              <p className="text-[10.5px] text-muted-foreground mt-0.5">
                Lowest SEO health scores · top {analysis.needsAttention.length || 5}
              </p>
            </div>
          </div>
          <MovementList rows={analysis.needsAttention} variant="loser" />
        </div>
      </div>

      {analysis.clientsEvaluated === 0 && (
        <div className="flex flex-col items-center text-center py-6 mt-3 gap-2">
          <Users className="h-5 w-5 text-muted-foreground" />
          <p className="text-[12.5px] text-muted-foreground">
            No active clients to analyze in this window.
          </p>
        </div>
      )}
    </AnalyticsCard>
  );
}
