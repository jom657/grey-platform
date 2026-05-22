import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Formatters ────────────────────────────────────────────────────────────────

export function fmtNum(n: number, options?: { dash?: boolean }): string {
  if (n === 0 && options?.dash) return "—";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

export function fmtMoney(n: number, options?: { dash?: boolean }): string {
  if (n === 0 && options?.dash) return "—";
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

export function fmtPct(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

export function fmtPctRaw(n: number, digits = 1): string {
  // value already 0..100 (Google Ads CTR/conv_rate come in as percentages
  // sometimes; we double-check the magnitude). Keep simple: always treat
  // as percentage value with no extra multiplication.
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)}%`;
}

export function fmtDecimal(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

export function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds === 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// ── Sub-card chrome ──────────────────────────────────────────────────────────
// These are the *real* cards when the parent AnalyticsCard is `variant="container"`.
// Joined as a plain string + applied via template literal so tailwind-merge
// can't strip the `dark:bg-card` base color underneath `dark:bg-gradient-to-b`.
// Slightly softer than the parent PulseCard (rounded-xl vs 2xl, lighter
// shadow) so they read as "lifted content" inside the outline frame.
export const SUBCARD_CHROME = [
  // Light: existing soft white lifted sub-card (unchanged)
  "relative rounded-[8px] border border-border/60",
  "bg-gradient-to-b from-primary/[0.03] via-card to-card",
  "shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)]",
  // Dark: the `.analytics-subcard` CSS hook in globals.css paints the
  // reference's `.data-card` recipe — rgba(255,255,255,0.045) on a hairline
  // border. The class wins over the light Tailwind chrome inside .dark.
  "analytics-subcard",
].join(" ");

// ── Tile — compact sub-card used inside platform sections for density ─────────

export function Tile({
  title,
  hint,
  right,
  children,
  className,
}: {
  title?: string;
  hint?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`${SUBCARD_CHROME} p-3.5 flex flex-col min-w-0${className ? ` ${className}` : ""}`}
    >
      {(title || right) && (
        <div className="flex items-center justify-between gap-2 mb-2.5">
          {title && (
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground truncate">
              {title}
            </p>
          )}
          {right ?? (hint && <span className="text-[10px] text-muted-foreground">{hint}</span>)}
        </div>
      )}
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

/** Headline stat at the top of a tile (e.g. 198.8k / 26.81%). */
export function TileHeadline({
  value,
  delta,
  subValue,
}: {
  value: string;
  delta?: { pct: number | null; positiveIsGood?: boolean };
  subValue?: string;
}) {
  return (
    <div className="flex items-baseline gap-2 mb-1">
      <span className="text-[26px] font-bold tabular-nums tracking-tight leading-none">
        {value}
      </span>
      {delta && delta.pct !== null && (
        <span
          className={cn(
            "text-[11px] font-semibold tabular-nums",
            (delta.pct >= 0) === (delta.positiveIsGood ?? true)
              ? "text-emerald-600 dark:text-emerald-300"
              : "text-rose-600 dark:text-rose-300"
          )}
        >
          {delta.pct >= 0 ? "▲" : "▼"} {Math.abs(delta.pct)}%
        </span>
      )}
      {subValue && (
        <span className="text-[10.5px] text-muted-foreground">{subValue}</span>
      )}
    </div>
  );
}

// ── Subsection header — used inside a platform card to label a sub-area ──────

export function Subsection({
  label,
  hint,
  children,
  className,
  wrap = false,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** When true, wraps children in the same lifted SUBCARD_CHROME used by
   *  MetricTile / Tile. Use for chart-only or table-only subsections so the
   *  data viz sits on a card that matches the metric tiles above it. Leave
   *  off for grid-of-tiles subsections (the tiles already lift themselves). */
  wrap?: boolean;
}) {
  return (
    <div className={cn("border-t border-border/50 dark:border-foreground/[0.08] pt-5 mt-5 first:border-t-0 first:pt-0 first:mt-0", className)}>
      <div className="flex items-baseline justify-between gap-2 mb-3">
        <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
          {label}
        </p>
        {hint && <span className="text-[10.5px] text-muted-foreground">{hint}</span>}
      </div>
      {wrap ? (
        <div className={`${SUBCARD_CHROME} analytics-subcard-flat p-3.5`}>{children}</div>
      ) : (
        children
      )}
    </div>
  );
}

// ── Section header used at the top of each platform card ──────────────────────

export function SectionHeader({
  icon: Icon,
  iconImage,
  iconAlt,
  title,
  subtitle,
  iconClass = "bg-primary/12 text-primary ring-primary/25",
  right,
}: {
  /** Either pass a lucide icon component OR `iconImage` (image URL). When
   *  both are provided, the image wins. */
  icon?: React.ComponentType<{ className?: string }>;
  iconImage?: string;
  iconAlt?: string;
  title: string;
  subtitle?: string;
  iconClass?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-3 min-w-0">
        {iconImage ? (
          // Logo IS the chip — no surrounding plate. Sits at the same
          // 36px slot the icon-plate used to occupy so the title still
          // aligns with metric tiles below.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={iconImage}
            alt={iconAlt ?? title}
            className="h-9 w-9 shrink-0 object-contain"
            loading="lazy"
          />
        ) : Icon ? (
          <div
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0",
              iconClass
            )}
          >
            <Icon className="h-[17px] w-[17px]" />
          </div>
        ) : null}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
          {subtitle && (
            <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>
          )}
        </div>
      </div>
      {right}
    </div>
  );
}

// ── Metric tile (compact stat — used inside platform sections) ────────────────

/** Accepted for API compat — visually unified to brand-neutral chrome. */
export type MetricAccent = "primary" | "emerald" | "amber" | "rose" | "sky" | "accent" | "neutral";

/** Compute integer percent delta (rounded) between current and prior. */
function pctDelta(current: number, prior: number | undefined): number | null {
  if (prior == null || prior === 0 || !Number.isFinite(prior)) return null;
  if (!Number.isFinite(current)) return null;
  return Math.round(((current - prior) / prior) * 100);
}

export function MetricTile({
  label,
  value,
  /** Formatted prior-period value used in the "vs X" hint. */
  prior,
  /** Raw numbers used to compute the delta % indicator. */
  currentRaw,
  priorRaw,
  /** Whether a positive change is good (drives green/red color). Default true. */
  positiveIsGood = true,
  hint,
}: {
  label: string;
  value: string;
  prior?: string;
  currentRaw?: number;
  priorRaw?: number;
  positiveIsGood?: boolean;
  /** Accepted for API compat; chrome is unified. */
  accent?: MetricAccent;
  hint?: string;
}) {
  const delta =
    currentRaw != null && priorRaw != null ? pctDelta(currentRaw, priorRaw) : null;

  const deltaPositive = delta != null && delta > 0;
  const deltaNegative = delta != null && delta < 0;
  const deltaZero = delta === 0;
  const isGood = (deltaPositive && positiveIsGood) || (deltaNegative && !positiveIsGood);
  const isBad = (deltaNegative && positiveIsGood) || (deltaPositive && !positiveIsGood);

  return (
    <div
      className={`${SUBCARD_CHROME} px-3.5 py-3 transition-colors hover:border-border dark:hover:border-foreground/[0.18]`}
    >
      <p
        className={cn(
          "text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
        )}
      >
        {label}
      </p>
      <div className="flex items-baseline gap-1.5 mt-1.5">
        <span className="text-[20px] font-bold tabular-nums tracking-tight leading-none text-foreground">
          {value}
        </span>
        {delta != null && (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 text-[10.5px] font-semibold tabular-nums rounded-full px-1.5 py-[1px] ring-1 ring-inset",
              isGood && "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25",
              isBad && "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
              deltaZero && "bg-muted/60 text-muted-foreground ring-border/40"
            )}
          >
            {deltaPositive && <ArrowUp className="h-2.5 w-2.5" />}
            {deltaNegative && <ArrowDown className="h-2.5 w-2.5" />}
            {deltaZero && <Minus className="h-2.5 w-2.5" />}
            {Math.abs(delta)}%
          </span>
        )}
      </div>
      {(prior || hint) && (
        <p className="text-[10px] text-muted-foreground mt-1 truncate">
          {prior ? <>vs <span className="tabular-nums">{prior}</span> prior</> : hint}
        </p>
      )}
    </div>
  );
}

// ── Per-cell value + delta chip ──────────────────────────────────────────────
// Used inside AnalyticsDataTable cells to render `123 ▲12%` style cells.
// Computes the delta from the current + prior values, picks tone based on
// whether positive change is good (e.g. clicks: positive=good;
// position: positive=bad — lower rank is better), and handles the "new row"
// case where prior is null/0 by showing a bare ▲ with no percent.

const VALUE_FORMATTERS = {
  number: (n: number, _d: number) => fmtNum(n),
  money: (n: number, _d: number) => fmtMoney(n),
  pct: (n: number, d: number) => fmtPct(n, d),
  pctRaw: (n: number, d: number) => fmtPctRaw(n, d),
  decimal: (n: number, d: number) => fmtDecimal(n, d),
} as const;

export type MetricCellFormat = keyof typeof VALUE_FORMATTERS;

export function MetricCell({
  value,
  prior,
  format = "number",
  /** `true` → +Δ green (e.g. clicks). `false` → −Δ green (e.g. position rank). */
  positiveIsGood = true,
  digits = 1,
  /** When true, render even zero values; otherwise zeros render with no chip. */
  forceChip = false,
}: {
  value: number;
  prior?: number | null;
  format?: MetricCellFormat;
  positiveIsGood?: boolean;
  digits?: number;
  forceChip?: boolean;
}) {
  const formatted = VALUE_FORMATTERS[format](value, digits);

  // "New" = current has a value but prior is missing or zero.
  const isNew = (prior == null || prior === 0) && value > 0;
  const hasBoth = prior != null && prior > 0 && Number.isFinite(value);
  const delta = hasBoth ? Math.round(((value - prior) / prior) * 100) : null;

  const deltaPositive = delta != null && delta > 0;
  const deltaNegative = delta != null && delta < 0;
  const deltaZero = delta === 0;
  const isGood =
    (deltaPositive && positiveIsGood) || (deltaNegative && !positiveIsGood);
  const isBad =
    (deltaNegative && positiveIsGood) || (deltaPositive && !positiveIsGood);

  const showChip = (isNew || delta !== null) && (forceChip || value > 0);

  // Bare arrow only — no pill, no ring, no percent text. Just a colored
  // chevron sitting beside the value. Color carries the good/bad signal.
  const tone = isNew || isGood
    ? "text-emerald-500 dark:text-emerald-400"
    : isBad
      ? "text-rose-500 dark:text-rose-400"
      : "text-muted-foreground";

  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span>{formatted}</span>
      {showChip && (
        <span className={cn("inline-flex items-center leading-none", tone)}>
          {(isNew || deltaPositive) && <ArrowUp className="h-3 w-3" strokeWidth={2.75} />}
          {!isNew && deltaNegative && <ArrowDown className="h-3 w-3" strokeWidth={2.75} />}
          {!isNew && deltaZero && <Minus className="h-3 w-3" strokeWidth={2.75} />}
        </span>
      )}
    </span>
  );
}

// ── Horizontal bar row (for breakdown lists) ──────────────────────────────────

export function BarRow({
  label,
  value,
  pct,
  hint,
  barClass = "bg-gradient-to-r from-primary/40 to-primary",
  valueFormat = "number",
}: {
  label: string;
  value: number;
  /** 0..1 width fraction. */
  pct: number;
  hint?: string;
  /** Tailwind classes for the filled portion. Pass a section-specific gradient
   *  (e.g. "bg-gradient-to-r from-emerald-500/40 to-emerald-500") to give the
   *  bar visual identity that matches its parent section. */
  barClass?: string;
  valueFormat?: "number" | "money" | "pct";
}) {
  const formatted =
    valueFormat === "money"
      ? fmtMoney(value)
      : valueFormat === "pct"
        ? fmtPct(value)
        : fmtNum(value);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-foreground/85 truncate" title={label}>
          {label}
        </span>
        <span className="text-[12px] font-semibold tabular-nums text-foreground/95 shrink-0">
          {formatted}
          {hint && (
            <span className="ml-1.5 text-[10.5px] font-normal text-muted-foreground">
              {hint}
            </span>
          )}
        </span>
      </div>
      <div className="h-[5px] w-full rounded-full bg-muted-foreground/12 overflow-hidden ring-1 ring-inset ring-foreground/[0.03]">
        <div
          className={cn("h-full rounded-full transition-[width] duration-500", barClass)}
          style={{ width: `${Math.min(100, Math.max(0, pct * 100))}%` }}
        />
      </div>
    </div>
  );
}

// ── Compact data table chrome ─────────────────────────────────────────────────

export type Column<T> = {
  key: string;
  header: string;
  align?: "left" | "right";
  render: (row: T) => React.ReactNode;
  className?: string;
};

export function AnalyticsDataTable<T>({
  rows,
  columns,
  emptyMessage = "No data in this window.",
  /** Cap visible rows by container height; older rows scroll. Default 320px. */
  maxHeight = 320,
}: {
  rows: T[];
  columns: Column<T>[];
  emptyMessage?: string;
  maxHeight?: number;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-[12px] text-muted-foreground py-6 text-center">
        {emptyMessage}
      </p>
    );
  }
  // Table sits inside the lifted SUBCARD_CHROME so it matches the metric
  // tiles and chart sub-cards in the same section. Header gets a stronger
  // chrome (denser bg + teal hairline underline + brighter label color),
  // body rows alternate via even:bg-* for scannability, and hover paints a
  // left-edge teal accent + brighter row bg. First column is treated as
  // the row label (brighter text, medium weight) and right-aligned
  // numerics get bumped to text-foreground for value emphasis.
  return (
    <div
      className={`${SUBCARD_CHROME} analytics-subcard-flat overflow-auto`}
      style={{ maxHeight }}
    >
      <table className="w-full text-[12.5px] border-collapse">
        <thead className="sticky top-0 z-10 backdrop-blur-md">
          <tr
            className={cn(
              // Light: solid muted band with a clear primary underline.
              "bg-muted/70 border-b-2 border-primary/25",
              // Dark: distinctly teal-tinted band so it has its own color
              // identity vs the white-tinted body rows. Uses the design
              // system's teal `#18cfe3` at low opacity layered on a darker
              // navy base — yields a cool slate-teal that's clearly
              // different from the rows above and below. Hairline teal
              // underline pins the bottom edge.
              "dark:bg-gradient-to-b dark:from-[rgba(24,207,227,0.18)] dark:to-[rgba(24,207,227,0.10)] dark:border-primary/60"
            )}
          >
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn(
                  "px-3 py-2.5 text-[10.5px] uppercase tracking-[0.12em] font-bold text-foreground/70 dark:text-primary/85",
                  c.align === "right" ? "text-right" : "text-left",
                  c.className
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={i}
              className={cn(
                "group relative border-b border-border/30 last:border-0 transition-colors",
                "dark:border-foreground/[0.06]",
                // Zebra: every other row gets a faint lift so the eye can
                // track across wide tables without ruling lines.
                "even:bg-foreground/[0.015] dark:even:bg-foreground/[0.025]",
                // Hover: brighter row bg + left-edge teal accent via
                // box-shadow inset so it doesn't shift layout.
                "hover:bg-primary/[0.04] dark:hover:bg-foreground/[0.06]",
                "hover:shadow-[inset_2px_0_0_0_var(--primary)]"
              )}
            >
              {columns.map((c, ci) => (
                <td
                  key={c.key}
                  className={cn(
                    "px-3 py-2.5 align-middle",
                    // First column reads as the row label.
                    ci === 0 && "font-medium text-foreground",
                    // Right-aligned numerics get full-strength foreground +
                    // tabular-nums so value columns pop against labels.
                    c.align === "right" && "text-right tabular-nums font-semibold text-foreground",
                    // Body cells (middle textual columns) sit at slightly
                    // muted foreground so the first column + numerics lead.
                    ci !== 0 && c.align !== "right" && "text-foreground/75",
                    c.className
                  )}
                >
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
