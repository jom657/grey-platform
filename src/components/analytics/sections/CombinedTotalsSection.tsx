import {
  Activity,
  DollarSign,
  Eye,
  MousePointerClick,
  PhoneCall,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { SectionHeader, fmtMoney, fmtNum } from "../primitives";
import { cn } from "@/lib/utils";
import type { CombinedTotals } from "@/lib/magnet/detailed-types";

function Stat({
  icon: Icon,
  label,
  value,
  iconBg,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  iconBg: string;
}) {
  return (
    <div className="flex items-center gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] px-3 py-3">
      <div
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0",
          iconBg
        )}
      >
        <Icon className="h-[17px] w-[17px]" />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
          {label}
        </p>
        <p className="text-[18px] font-bold tabular-nums tracking-tight leading-tight">
          {value}
        </p>
      </div>
    </div>
  );
}

export function CombinedTotalsSection({
  totals,
  scopeLabel,
  windowLabel,
}: {
  totals: CombinedTotals;
  scopeLabel: string;
  windowLabel: string;
}) {
  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        icon={TrendingUp}
        title="Combined totals"
        subtitle={`Across every platform · ${scopeLabel} · ${windowLabel.toLowerCase()}`}
      />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Stat
          icon={DollarSign}
          label="Total paid spend"
          value={fmtMoney(totals.totalSpend)}
          iconBg="bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25"
        />
        <Stat
          icon={Users}
          label="Total leads"
          value={fmtNum(totals.totalLeads)}
          iconBg="bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
        />
        <Stat
          icon={PhoneCall}
          label="Total calls"
          value={fmtNum(totals.totalCalls)}
          iconBg="bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
        />
        <Stat
          icon={Activity}
          label="Total GA sessions"
          value={fmtNum(totals.totalSessions)}
          iconBg="bg-primary/12 text-primary ring-primary/25"
        />
        <Stat
          icon={Eye}
          label="Total impressions"
          value={fmtNum(totals.totalImpressions)}
          iconBg="bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25"
        />
        <Stat
          icon={MousePointerClick}
          label="Total clicks"
          value={fmtNum(totals.totalClicks)}
          iconBg="bg-accent/15 text-foreground ring-accent/30"
        />
        <Stat
          icon={Target}
          label="Conversions (leads + Ads conv.)"
          value={fmtNum(totals.totalConversions)}
          iconBg="bg-violet-500/12 text-violet-600 dark:text-violet-300 ring-violet-500/25"
        />
        <Stat
          icon={Users}
          label="Total users (GA)"
          value={fmtNum(totals.totalUsers)}
          iconBg="bg-primary/12 text-primary ring-primary/25"
        />
      </div>
    </AnalyticsCard>
  );
}
