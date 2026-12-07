"use client";

// Shared primitives for the analytics views, in the agencyseo.ai look (spec
// docs/superpowers/specs/2026-12-05-analytics-agencyseo-look-design.md):
// white cards inside the analytics panel, sentence-case labels, change shown
// as an arrow + percentage, red as the only data colour. Every source view is
// a composition of these, so the look changes here, once.

import { TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { AnimatedNumber } from "./AnimatedNumber";
import { MiniArea } from "./charts";

// ── Formatters (match reference Dashboard-embed.html) ────────────────────────

// fmtNum / fmtMoney live in a plain module so server components can call them too.
export { fmtMoney, fmtNum } from "./number-format";

/** Display a fractional ratio as a percent. Treats values >1 as already in
 *  percent form (some Google Ads columns come in scaled). */
export function fmtPct(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) > 1) return `${n.toFixed(digits)}%`;
  return `${(n * 100).toFixed(digits)}%`;
}

export function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds === 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ── Change (was a pill) ──────────────────────────────────────────────────────

/** Period-over-period change as an arrow + percentage. One decimal under 100%, whole from 100% up.
 *  Green when the move is good (down for cost metrics with `invertDelta`), red when bad. */
export function DeltaPill({
  current,
  prior,
  invertDelta = false,
}: {
  current: number | null | undefined;
  prior: number | null | undefined;
  invertDelta?: boolean;
}) {
  if (current == null || prior == null || prior === 0 || current === prior) {
    return (
      <span className="an-trend" title={prior == null ? "No earlier data yet" : undefined}>
        —
      </span>
    );
  }
  const pct = ((current - prior) / prior) * 100;
  const up = pct > 0;
  const good = up !== invertDelta;
  const abs = Math.abs(pct);
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`an-trend ${good ? "up" : "down"}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {pct >= 999 ? "+999%+" : pct <= -999 ? "−999%+" : `${abs >= 100 ? Math.round(abs) : abs.toFixed(1)}%`}
    </span>
  );
}

// ── KPI card ────────────────────────────────────────────────────────────────

export function SourceKpiCard({
  label,
  value,
  context,
  current,
  prior,
  invertDelta = false,
  valueColor,
  spark,
}: {
  label: string;
  value: string;
  context?: string;
  /** Raw current value used to compute the change. */
  current?: number | null;
  /** Raw prior value. */
  prior?: number | null;
  /** When true, downward movement is good (CPC, CPL, bounce rate). */
  invertDelta?: boolean;
  /** Override the value color (e.g. a risk figure like past-due). */
  valueColor?: string;
  /** Daily values for the red sparkline under the number. */
  spark?: number[];
}) {
  return (
    <AnalyticsCard>
      <p className="text-[14px] text-muted-foreground truncate">{label}</p>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className="text-[26px] font-bold leading-[1.1] tabular-nums tracking-tight text-foreground"
          style={valueColor ? { color: valueColor } : undefined}
        >
          <AnimatedNumber value={value} />
        </span>
        {current != null && <DeltaPill current={current} prior={prior} invertDelta={invertDelta} />}
      </div>
      {context && <p className="mt-1 text-[12.5px] text-muted-foreground truncate">{context}</p>}
      {spark && spark.length > 1 && (
        <div className="mt-2">
          <MiniArea values={spark} />
        </div>
      )}
    </AnalyticsCard>
  );
}

// ── Card wrappers ────────────────────────────────────────────────────────────

function CardHead({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-[18px] pt-4">
      <div className="min-w-0">
        <h3 className="text-[16px] font-semibold tracking-tight text-foreground">{title}</h3>
        {subtitle && <p className="mt-0.5 text-[13.5px] text-muted-foreground">{subtitle}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

/** Title + body card. */
export function ChartCard({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <AnalyticsCard className="!p-0">
      <CardHead title={title} subtitle={subtitle} right={right} />
      <div className="px-[18px] pb-4 pt-3">{children}</div>
    </AnalyticsCard>
  );
}

/** Same chrome as ChartCard with an edge-to-edge body for tables. Long tables
 *  scroll inside `.analytics-table-scroll` (sticky header) instead of pushing the page down. */
export function TableCard({
  title,
  subtitle,
  right,
  children,
  maxHeight = 520,
}: {
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  /** Caps the table body height (px) before it scrolls. `null` = no cap. */
  maxHeight?: number | null;
}) {
  return (
    <AnalyticsCard className="!p-0">
      <CardHead title={title} subtitle={subtitle} right={right} />
      <div className="mt-2 px-2 pb-1.5">
        {maxHeight == null ? (
          children
        ) : (
          <div className="analytics-table-scroll" style={{ maxHeight: `${maxHeight}px` }}>
            {children}
          </div>
        )}
      </div>
    </AnalyticsCard>
  );
}

// ── Chips, pills, badges ─────────────────────────────────────────────────────

export function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[10px] px-2.5 h-7 text-[13px] font-medium border border-border text-muted-foreground whitespace-nowrap">
      {children}
    </span>
  );
}

/** Empty state: a soft square icon tile, a title and one line. `iconColor` is kept for API
 *  compatibility; the tile is neutral (red is reserved for data). */
export function EmptyStateCard({
  icon: Icon,
  title,
  description,
}: {
  icon: React.ComponentType<{ className?: string }>;
  iconColor?: string;
  title: string;
  description: string;
}) {
  return (
    <AnalyticsCard>
      <div className="flex flex-col items-center px-6 py-8 text-center">
        <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--an-sunk)] text-muted-foreground">
          <Icon className="h-5 w-5" />
        </span>
        <h3 className="text-[16px] font-semibold text-foreground">{title}</h3>
        <p className="mt-1 max-w-[420px] text-[13.5px] text-muted-foreground">{description}</p>
      </div>
    </AnalyticsCard>
  );
}

// ── Bar list (red) ───────────────────────────────────────────────────────────

/** Label, red bar, value per row. `color` is kept for API compatibility; bars are always the series red. */
export function BarList({
  data,
  formatValue,
}: {
  data: { label: string; value: number }[];
  color?: string;
  formatValue?: (v: number) => string;
}) {
  if (data.length === 0) return <p className="py-3 text-center text-[13px] text-muted-foreground">No data in this period.</p>;
  const fmt = formatValue ?? ((v: number) => v.toLocaleString());
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="grid gap-[11px]">
      {data.map((d, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(60px,90px)_auto] items-center gap-2.5 text-[13.5px]">
          <span className="truncate text-muted-foreground" title={d.label}>
            {d.label}
          </span>
          <span className="h-1.5 overflow-hidden rounded-full bg-[var(--an-sunk)]">
            <span className="an-bar-x block h-full rounded-full bg-[var(--an-series)]" style={{ width: `${(d.value / max) * 100}%` }} />
          </span>
          <span className="text-right font-semibold tabular-nums text-foreground">{fmt(d.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** Breakdown card = ChartCard + BarList. */
export function BreakdownCard({
  title,
  data,
  color,
  formatValue,
}: {
  title: string;
  data: { label: string; value: number }[];
  color?: string;
  formatValue?: (v: number) => string;
}) {
  return (
    <ChartCard title={title}>
      <BarList data={data} color={color} formatValue={formatValue} />
    </ChartCard>
  );
}

// ── Hour heat strip ──────────────────────────────────────────────────────────

/** 24 hourly cells shaded in the series red. `color` is kept for API compatibility. */
export function HourHeat({
  data,
}: {
  /** 24 buckets keyed by hour 0..23. Missing buckets render as empty. */
  data: { hour: number; value: number }[];
  color?: string;
}) {
  const byHour = new Map<number, number>();
  for (const d of data) byHour.set(d.hour, d.value);
  const max = Math.max(...Array.from(byHour.values()), 1);
  return (
    <div className="relative pb-6">
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: "repeat(24, 1fr)" }}>
        {Array.from({ length: 24 }, (_, h) => {
          const v = byHour.get(h) ?? 0;
          const intensity = v / max;
          return (
            <div
              key={h}
              title={`${h.toString().padStart(2, "0")}:00: ${v}`}
              style={{
                aspectRatio: "1 / 1.6",
                background: intensity === 0 ? "var(--an-sunk)" : `color-mix(in oklab, var(--an-series) ${12 + intensity * 78}%, transparent)`,
                borderRadius: 4,
              }}
            />
          );
        })}
      </div>
      <div className="absolute -bottom-1 left-0 right-0 grid gap-[3px]" style={{ gridTemplateColumns: "repeat(24, 1fr)" }}>
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className={`text-center text-[10px] tabular-nums ${h % 4 === 0 ? "text-muted-foreground" : "text-transparent"}`}>
            {h % 4 === 0 ? `${h}h` : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Section title ────────────────────────────────────────────────────────────

/** A plain section heading with an optional right slot. `icon` is kept for API compatibility. */
export function SectionTitle({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[13.5px] text-muted-foreground">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

// ── Tables ───────────────────────────────────────────────────────────────────

export function DataTable({ children }: { children: React.ReactNode }) {
  return <table className="w-full border-collapse text-[14px]">{children}</table>;
}

export function Th({
  children,
  width,
  align = "left",
  onClick,
  active,
}: {
  children?: React.ReactNode;
  width?: string;
  align?: "left" | "right";
  onClick?: () => void;
  active?: boolean;
}) {
  return (
    <th
      onClick={onClick}
      className={`border-b border-border px-2.5 py-2.5 text-[13px] font-medium select-none ${active ? "text-foreground" : "text-muted-foreground"} ${onClick ? "cursor-pointer" : ""}`}
      style={{ width, textAlign: align }}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  className,
}: {
  children?: React.ReactNode;
  align?: "left" | "right";
  /** Kept for API compatibility; figures use tabular numerals either way. */
  mono?: boolean;
  className?: string;
}) {
  return (
    <td
      className={`border-b border-border/70 px-2.5 py-[11px] align-middle tabular-nums text-foreground/85 ${className ?? ""}`}
      style={{ textAlign: align }}
    >
      {children}
    </td>
  );
}

// ── Status ───────────────────────────────────────────────────────────────────

export function StatusPill({ status }: { status: "active" | "paused" | "review" | "removed" | (string & {}) }) {
  const dot = status === "active" ? "bg-[var(--an-up)]" : status === "review" ? "bg-amber-500" : "bg-muted-foreground/60";
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] capitalize text-muted-foreground">
      <span className={`inline-block h-[7px] w-[7px] rounded-full ${dot}`} />
      {status}
    </span>
  );
}

/** A thin red progress bar. `color` is kept for API compatibility. */
export function ProgressBar({ value, max = 100 }: { value: number; max?: number; color?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--an-sunk)]">
      <div className="an-bar-x h-full rounded-full bg-[var(--an-series)]" style={{ width: `${pct}%` }} />
    </div>
  );
}
