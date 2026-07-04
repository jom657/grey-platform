"use client";

// Shared primitives for the per-source views (Google Ads, FB Ads, LSA, GSC,
// Bing, GA, LLM, Forms, Calls). These mirror the reference's small set of
// recipes in sources.jsx + charts.jsx so each per-source view is just a
// composition of these.
//
// Difference from the existing `primitives.tsx`:
//   • No outer `AnalyticsCard` wrap — every primitive is a top-level flat
//     card on the canvas, matching the reference's "each card stands alone"
//     layout. (The original primitives.tsx wraps everything in a container
//     card with subsections inside, which gives the "card-in-card" look we
//     pulled out of source views.)
//   • Compact KpiCard with delta pill (no icon chip / no sparkline) — the
//     per-source KPI grids in the reference are flat rows of these.

import { AnalyticsCard } from "./AnalyticsCard";

// ── Formatters (match reference Dashboard-embed.html) ────────────────────────

export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

export function fmtMoney(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `$${Math.round(n / 1_000)}k`;
  if (abs >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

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

// ── Delta pill ───────────────────────────────────────────────────────────────

export function DeltaPill({
  current,
  prior,
  invertDelta = false,
}: {
  current: number | null | undefined;
  prior: number | null | undefined;
  invertDelta?: boolean;
}) {
  // Flat-zero: both periods reported zero. Render as a neutral "— 0%" pill
  // to match the reference's "no activity" tile state ($0 / 0 / "— 0%"). The
  // bare "—" pill is reserved for unknown (null) inputs.
  if ((current ?? 0) === 0 && (prior ?? 0) === 0) {
    if (current == null && prior == null) {
      return <span className="pill pill-neutral">—</span>;
    }
    return <span className="pill pill-neutral">— 0%</span>;
  }
  // Unknown prior — can't compute a percent.
  if (current == null || prior == null || prior === 0) {
    return <span className="pill pill-neutral">—</span>;
  }
  const pct = Math.round(((current - prior) / prior) * 100);
  if (pct === 0) return <span className="pill pill-neutral">— 0%</span>;
  const positive = pct > 0;
  const isGood = (positive && !invertDelta) || (!positive && invertDelta);
  const cls = isGood ? "pill pill-pos" : "pill pill-neg";
  const arrow = positive ? "↑" : "↓";
  const abs = Math.abs(pct);
  const display = abs >= 1000 ? `${Math.round(abs / 100)}x` : `${abs}%`;
  return (
    <span className={cls}>
      {arrow} {display}
    </span>
  );
}

// ── Compact KPI card (used in per-source grids) ──────────────────────────────

export function SourceKpiCard({
  label,
  value,
  context,
  current,
  prior,
  invertDelta = false,
  valueColor,
}: {
  label: string;
  value: string;
  context?: string;
  /** Raw current value used to compute the delta pill. */
  current?: number | null;
  /** Raw prior value. */
  prior?: number | null;
  /** When true, downward movement is good (CPC, CPL, bounce rate). */
  invertDelta?: boolean;
  /** Override the value color (e.g. a risk figure like past-due). */
  valueColor?: string;
}) {
  return (
    <AnalyticsCard variant="elevated" className="!p-0">
      <div style={{ padding: "18px 18px 16px" }}>
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span
            className="text-[10.5px] font-medium uppercase tracking-[0.14em]"
            style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
          >
            {label}
          </span>
          <DeltaPill current={current} prior={prior} invertDelta={invertDelta} />
        </div>
        <div
          className="text-[28px] font-semibold tabular-nums leading-[1.1]"
          style={{
            color: valueColor ?? "var(--text-0, currentColor)",
            letterSpacing: "-0.02em",
          }}
        >
          {value}
        </div>
        {context && (
          <p
            className="text-[11.5px] mt-1.5 truncate"
            style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
          >
            {context}
          </p>
        )}
      </div>
    </AnalyticsCard>
  );
}

// ── Card wrappers ────────────────────────────────────────────────────────────

/** Header + body card. Header row carries an uppercase title + optional
 *  subtitle + right slot (chip, total, action). Body slot is the children. */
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
    <AnalyticsCard variant="container" className="!p-0">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border/40">
        <div className="min-w-0">
          <h3
            className="text-[13px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            {title}
          </h3>
          {subtitle && (
            <p
              className="text-[11.5px] mt-1"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              {subtitle}
            </p>
          )}
        </div>
        {right}
      </div>
      <div className="px-5 py-4">{children}</div>
    </AnalyticsCard>
  );
}

/** Same chrome as ChartCard but with `padding: 0` body — used by tables
 *  that paint their own edge-to-edge cells. The table body sits inside a
 *  scrollable container with a sticky `<thead>` so long tables (e.g.
 *  Google Ads "Top campaigns") don't push the rest of the page down —
 *  CSS rules live in `globals.css` under `.analytics-table-scroll`. */
export function TableCard({
  title,
  subtitle,
  right,
  children,
  /** Caps the table body height (px) before it becomes scrollable. Default
   *  matches the reference's ~12-row visible region. Set to `null` to
   *  disable the scroll cap (e.g. when the table is intentionally short). */
  maxHeight = 520,
}: {
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  maxHeight?: number | null;
}) {
  return (
    <AnalyticsCard variant="container" className="!p-0">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border/40">
        <div className="min-w-0">
          <h3
            className="text-[13px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            {title}
          </h3>
          {subtitle && (
            <p
              className="text-[11.5px] mt-1"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              {subtitle}
            </p>
          )}
        </div>
        {right}
      </div>
      {maxHeight == null ? (
        children
      ) : (
        <div
          className="analytics-table-scroll"
          style={{ maxHeight: `${maxHeight}px` }}
        >
          {children}
        </div>
      )}
    </AnalyticsCard>
  );
}

// ── Chips, pills, badges ─────────────────────────────────────────────────────

export function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground whitespace-nowrap">
      {children}
    </span>
  );
}

// ── Empty state ──────────────────────────────────────────────────────────────

export function EmptyStateCard({
  icon: Icon,
  iconColor,
  title,
  description,
}: {
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  title: string;
  description: string;
}) {
  return (
    <AnalyticsCard variant="container" className="!p-0">
      <div className="px-8 py-10 flex flex-col items-center text-center">
        <span
          className="inline-flex h-14 w-14 items-center justify-center rounded-[14px] border mb-3.5"
          style={{
            background: `color-mix(in oklab, ${iconColor} 14%, transparent)`,
            borderColor: `color-mix(in oklab, ${iconColor} 22%, rgba(220,226,222,0.18))`,
            color: iconColor,
          }}
        >
          <Icon className="h-6 w-6" />
        </span>
        <h3
          className="text-[16px] font-semibold"
          style={{ color: "var(--text-0, currentColor)" }}
        >
          {title}
        </h3>
        <p
          className="text-[13px] mt-1.5 max-w-[420px]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          {description}
        </p>
      </div>
    </AnalyticsCard>
  );
}

// ── Horizontal bar list (used in breakdown cards) ────────────────────────────

export function BarList({
  data,
  color = "var(--accent, #18cfe3)",
  formatValue,
}: {
  data: { label: string; value: number }[];
  color?: string;
  formatValue?: (v: number) => string;
}) {
  if (data.length === 0)
    return (
      <p className="text-[11.5px] text-muted-foreground py-3 text-center">
        No data.
      </p>
    );
  const fmt = formatValue ?? ((v: number) => v.toLocaleString());
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="flex flex-col gap-2.5">
      {data.map((d, i) => (
        <div key={i}>
          <div className="flex items-baseline justify-between mb-1">
            <span
              className="text-[12px] truncate"
              style={{ color: "var(--text-1, hsl(220 14% 78%))" }}
            >
              {d.label}
            </span>
            <span
              className="text-[12px] font-medium tabular-nums shrink-0 ml-2"
              style={{ color: "var(--text-0, currentColor)" }}
            >
              {fmt(d.value)}
            </span>
          </div>
          <div
            className="h-[4px] rounded-full overflow-hidden"
            style={{ background: "rgba(255, 255, 255, 0.05)" }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${(d.value / max) * 100}%`,
                background: `linear-gradient(90deg, ${color}, color-mix(in oklab, ${color} 60%, transparent))`,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Breakdown card = ChartCard + BarList. Used for the 4-col breakdown strips
 *  on LSA, GHL Forms, etc. */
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

// ── 24-hour heatmap (Calls "Time of Day") ────────────────────────────────────

export function HourHeat({
  data,
  color = "var(--c-organic, #36d399)",
}: {
  /** 24 buckets keyed by hour 0..23. Missing buckets render as empty. */
  data: { hour: number; value: number }[];
  color?: string;
}) {
  // Index by hour so callers can pass sparse arrays.
  const byHour = new Map<number, number>();
  for (const d of data) byHour.set(d.hour, d.value);
  const max = Math.max(...Array.from(byHour.values()), 1);

  return (
    <div className="relative pb-6">
      <div
        className="grid gap-[3px]"
        style={{ gridTemplateColumns: "repeat(24, 1fr)" }}
      >
        {Array.from({ length: 24 }, (_, h) => {
          const v = byHour.get(h) ?? 0;
          const intensity = v / max;
          return (
            <div
              key={h}
              title={`${h.toString().padStart(2, "0")}:00 — ${v}`}
              style={{
                aspectRatio: "1 / 1.6",
                background:
                  intensity === 0
                    ? "rgba(255,255,255,0.03)"
                    : `color-mix(in oklab, ${color} ${10 + intensity * 70}%, transparent)`,
                borderRadius: 4,
              }}
            />
          );
        })}
      </div>
      <div
        className="grid gap-[3px] absolute left-0 right-0 -bottom-1"
        style={{ gridTemplateColumns: "repeat(24, 1fr)" }}
      >
        {Array.from({ length: 24 }, (_, h) => (
          <span
            key={h}
            className="text-[10px] tabular-nums text-center"
            style={{
              color:
                h % 4 === 0 ? "var(--text-3, hsl(220 10% 40%))" : "transparent",
            }}
          >
            {h % 4 === 0 ? `${h}h` : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Section title — uppercase eyebrow + horizontal gradient line ─────────────
// Same recipe as the "CLIENT HEALTH" / "OVERALL ANALYSIS" eyebrows on the
// Overview body, scoped here so every source-view's section separator gets
// the identical chrome:
//
//   [icon] UPPERCASE TITLE  ──────────────────────────────  [right slot]
//   subtitle description (optional, rendered below the eyebrow row)
//
// The icon defaults to `Layers` so callers can stay terse; pass `icon={X}`
// to override (e.g. `Layers` for "By source", `BarChart3` for "Breakdowns").

import { Layers as LayersIcon, type LucideIcon } from "lucide-react";

export function SectionTitle({
  title,
  subtitle,
  right,
  icon: Icon = LayersIcon,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  /** Lucide icon component. Defaults to Layers. */
  icon?: LucideIcon;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary whitespace-nowrap">
          <Icon className="h-3 w-3" />
          {title}
        </p>
        <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        {right}
      </div>
      {subtitle && (
        <p
          className="text-[12px]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
}

// ── Data table — minimal chrome ──────────────────────────────────────────────

export function DataTable({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <table
      style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
    >
      {children}
    </table>
  );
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
      style={{
        width,
        textAlign: align,
        padding: "12px 16px",
        borderBottom: "1px solid var(--line, rgba(220, 226, 222, 0.08))",
        fontSize: 10.5,
        fontWeight: 500,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: active
          ? "var(--text-1, currentColor)"
          : "var(--text-3, hsl(220 10% 40%))",
        cursor: onClick ? "pointer" : "default",
        userSelect: "none",
      }}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  mono = false,
  className,
}: {
  children?: React.ReactNode;
  align?: "left" | "right";
  /** Render value as monospaced numeric (Geist Mono). */
  mono?: boolean;
  className?: string;
}) {
  return (
    <td
      className={className}
      style={{
        textAlign: align,
        padding: "14px 16px",
        borderBottom: "1px solid var(--line-faint, rgba(220, 226, 222, 0.04))",
        color: "var(--text-1, hsl(220 14% 78%))",
        verticalAlign: "middle",
        fontFamily: mono
          ? "var(--font-geist-mono, ui-monospace, monospace)"
          : undefined,
        fontVariantNumeric: mono ? "tabular-nums" : undefined,
      }}
    >
      {children}
    </td>
  );
}

// ── Status pill (e.g. campaign status) ───────────────────────────────────────

export function StatusPill({
  status,
}: {
  status: "active" | "paused" | "review" | "removed" | (string & {});
}) {
  const tone =
    status === "active"
      ? "pill pill-pos"
      : status === "review"
        ? "pill pill-warn"
        : status === "paused"
          ? "pill pill-neutral"
          : "pill pill-neutral";
  return (
    <span className={tone}>
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{ background: "currentColor" }}
      />
      {status}
    </span>
  );
}

// ── Progress bar (used in table cells like "Share" or "Completion") ─────────

export function ProgressBar({
  value,
  max = 100,
  color = "var(--accent, #18cfe3)",
}: {
  value: number;
  max?: number;
  color?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div
      className="h-1 rounded-full overflow-hidden"
      style={{ background: "rgba(255, 255, 255, 0.05)" }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{
          width: `${pct}%`,
          background: `linear-gradient(90deg, ${color}, color-mix(in oklab, ${color} 60%, transparent))`,
        }}
      />
    </div>
  );
}
