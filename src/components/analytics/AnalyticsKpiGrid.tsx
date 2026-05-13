import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  DollarSign,
  Eye,
  MousePointerClick,
  PhoneCall,
  TrendingUp,
  Users,
} from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { LeadsSparkline } from "./LeadsSparkline";
import type { OverviewKpis } from "@/lib/magnet/types";
import { cn } from "@/lib/utils";

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

function formatMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

function DeltaPill({
  pct,
  positiveIsGood = true,
}: {
  pct: number | null;
  positiveIsGood?: boolean;
}) {
  if (pct === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ring-1 ring-inset bg-muted/60 text-muted-foreground ring-border/40">
        New
      </span>
    );
  }
  const positive = pct >= 0;
  const good = positive === positiveIsGood;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ring-1 ring-inset",
        good
          ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
          : "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
      )}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" />
      ) : (
        <ArrowDownRight className="h-3 w-3" />
      )}
      {positive ? "+" : ""}
      {pct}%
    </span>
  );
}

type KpiAccent = "primary" | "emerald" | "amber" | "rose" | "sky" | "accent";

function KpiTile({
  icon: Icon,
  label,
  value,
  footnote,
  deltaPct,
  accent,
  iconBg,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  footnote?: string;
  deltaPct: number | null;
  accent: KpiAccent;
  iconBg: string;
}) {
  return (
    <AnalyticsCard accent={accent}>
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0",
              iconBg
            )}
          >
            <Icon className="h-[17px] w-[17px]" />
          </div>
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {label}
          </p>
        </div>
        <DeltaPill pct={deltaPct} />
      </div>
      <p className="text-[32px] font-bold tabular-nums tracking-tight leading-none text-foreground">
        {value}
      </p>
      {footnote && (
        <p className="text-[11px] text-muted-foreground mt-2 truncate">
          {footnote}
        </p>
      )}
    </AnalyticsCard>
  );
}

export function AnalyticsKpiGrid({
  kpis,
  windowLabel,
}: {
  kpis: OverviewKpis;
  windowLabel: string;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        <KpiTile
          icon={DollarSign}
          label="Paid spend"
          value={formatMoney(kpis.spend.current)}
          footnote={`FB ${formatMoney(kpis.spend.fb)} · Google ${formatMoney(kpis.spend.google)}`}
          deltaPct={kpis.spend.deltaPct}
          accent="amber"
          iconBg="bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25"
        />
        <KpiTile
          icon={Users}
          label="Leads"
          value={formatNumber(kpis.leads.current)}
          footnote={`GHL forms ${formatNumber(kpis.leads.ghlForms)} · LSA ${formatNumber(kpis.leads.lsa)}`}
          deltaPct={kpis.leads.deltaPct}
          accent="emerald"
          iconBg="bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
        />
        <KpiTile
          icon={PhoneCall}
          label="Calls"
          value={formatNumber(kpis.calls.current)}
          footnote="GHL call log"
          deltaPct={kpis.calls.deltaPct}
          accent="rose"
          iconBg="bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
        />
        <KpiTile
          icon={Activity}
          label="GA sessions"
          value={formatNumber(kpis.sessions.current)}
          footnote="All channels"
          deltaPct={kpis.sessions.deltaPct}
          accent="primary"
          iconBg="bg-primary/12 text-primary ring-primary/25"
        />
        <KpiTile
          icon={MousePointerClick}
          label="GSC clicks"
          value={formatNumber(kpis.gscClicks.current)}
          footnote={`${formatNumber(kpis.gscImpressions.current)} impressions`}
          deltaPct={kpis.gscClicks.deltaPct}
          accent="accent"
          iconBg="bg-accent/12 text-accent ring-accent/25"
        />
        <KpiTile
          icon={Eye}
          label="GSC impressions"
          value={formatNumber(kpis.gscImpressions.current)}
          footnote="Organic surface"
          deltaPct={kpis.gscImpressions.deltaPct}
          accent="sky"
          iconBg="bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25"
        />
      </div>

      <AnalyticsCard accent="emerald">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25">
              <TrendingUp className="h-[17px] w-[17px]" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold tracking-tight">
                Leads — daily
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Forms + LSA combined · {windowLabel.toLowerCase()}
              </p>
            </div>
          </div>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {windowLabel}
          </span>
        </div>
        <LeadsSparkline buckets={kpis.leadsByDay} />
      </AnalyticsCard>
    </div>
  );
}
