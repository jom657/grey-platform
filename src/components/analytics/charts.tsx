"use client";

import { useEffect, useId, useState } from "react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

// Track the rendered width of a chart container so the SVG can size itself
// to the actual pixel width. This replaces the previous `viewBox + width:100%
// + preserveAspectRatio="none"` recipe, which stretched every text node
// horizontally by the chart-to-viewBox ratio (1.5–1.7× on wide containers).
function useContainerWidth(fallback = 900): [(el: HTMLDivElement | null) => void, number] {
  // A callback ref: the chart's wrapper mounts only once there is data (the first
  // render is often "No data" while loading), so measure whenever it appears.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect.width ?? 0;
      if (cw > 0) setW(cw);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

// ── Number / axis-tick formatting ─────────────────────────────────────────────

function fmtAxis(v: number, mode: "number" | "money" = "number"): string {
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (mode === "money") {
    if (abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `$${(v / 1_000).toFixed(v >= 10_000 ? 0 : 1)}k`;
    return `$${Math.round(v)}`;
  }
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(v >= 10_000 ? 0 : 1)}k`;
  return `${Math.round(v)}`;
}

function fmtTooltip(v: number, mode: "number" | "money" = "number"): string {
  if (mode === "money")
    return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v)}`;
  return new Intl.NumberFormat("en-US").format(Math.round(v));
}

/** "Nice" round number ≥ max, used for y-axis top. */
function niceCeil(max: number): number {
  if (max <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(max)));
  const norm = max / pow;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * pow;
}

/** Pick N evenly-spaced indices across array length, always including first + last. */
function pickTicks(n: number, count: number): number[] {
  if (n <= 1) return [0];
  if (count >= n) return Array.from({ length: n }, (_, i) => i);
  const step = (n - 1) / (count - 1);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(Math.round(i * step));
  return Array.from(new Set(out));
}

/** Smooth path through points via Catmull-Rom → cubic bezier conversion.
 *  Produces the gentle premium-chart curve seen in tools like Vercel
 *  Analytics, Linear, and the SEO Command Dashboard reference, instead of
 *  the angular straight-segment look of `M L L L`. */
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function smoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2)
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  const tension = 0.5; // Catmull-Rom α — 0.5 gives a soft, eye-pleasing curve
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1.x + ((p2.x - p0.x) / 6) * tension * 2;
    const c2x = p2.x - ((p3.x - p1.x) / 6) * tension * 2;
    // Keep the curve between its two points' values: no dip below zero, no false peaks.
    const lo = Math.min(p1.y, p2.y);
    const hi = Math.max(p1.y, p2.y);
    const c1y = clamp(p1.y + ((p2.y - p0.y) / 6) * tension * 2, lo, hi);
    const c2y = clamp(p2.y - ((p3.y - p1.y) / 6) * tension * 2, lo, hi);
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/** Identity of a series' period: a new window redraws the chart, a re-render doesn't. */
function drawKey(points: { date: string }[]): string {
  return `${points.length}:${points[0]?.date ?? ""}:${points[points.length - 1]?.date ?? ""}`;
}

// ── Mini area sparkline (under KPI values) ────────────────────────────────────

/** A small red line over a fading red fill. Nothing for fewer than two points or an all-zero series. */
export function MiniArea({ values, height = 40 }: { values: number[]; height?: number }) {
  const gid = useId().replace(/:/g, "");
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const W = 200;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => ({
    x: (i / (values.length - 1)) * W,
    y: max === min ? height / 2 : 3 + (1 - (v - min) / span) * (height - 6),
  }));
  const line = smoothPath(pts);
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={`mini-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--an-series)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--an-series)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g className="an-draw">
        <path d={`${line} L ${W} ${height} L 0 ${height} Z`} fill={`url(#mini-${gid})`} />
        <path d={line} fill="none" stroke="var(--an-series)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  );
}

// ── Area chart with proper axes ───────────────────────────────────────────────

export function AreaSparkline({
  buckets,
  comparison,
  format: fmt = "number",
  accent = "text-[color:var(--an-series)]",
  label = "value",
  height = 380,
}: {
  buckets: { date: string; value: number }[];
  comparison?: { value: number }[];
  format?: "number" | "money";
  accent?: string;
  label?: string;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [wrapRef, containerW] = useContainerWidth(960);
  if (buckets.length === 0)
    return (
      <p className="text-[11px] text-muted-foreground py-6 text-center">No data.</p>
    );

  // Size the SVG to its actual container width so text glyphs render at
  // their natural metrics — no horizontal stretching from a fixed viewBox.
  const W = Math.max(320, containerW);
  const H = height;
  const PAD_L = 48; // y-axis labels
  const PAD_R = 16;
  const PAD_T = 14;
  const PAD_B = 26; // x-axis labels
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const compMatched =
    comparison && comparison.length === buckets.length ? comparison : null;
  const rawMax = Math.max(
    ...buckets.map((b) => b.value),
    ...(compMatched ? compMatched.map((c) => c.value) : []),
    0
  );
  const yMax = niceCeil(rawMax || 1);
  const stepX = buckets.length > 1 ? innerW / (buckets.length - 1) : 0;

  const points = buckets.map((b, i) => ({
    x: PAD_L + i * stepX,
    y: PAD_T + innerH - (b.value / yMax) * innerH,
    value: b.value,
    iso: b.date,
  }));
  const compPoints = compMatched
    ? compMatched.map((c, i) => ({
        x: PAD_L + i * stepX,
        y: PAD_T + innerH - (c.value / yMax) * innerH,
        value: c.value,
      }))
    : [];

  const linePath = smoothPath(points);
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(PAD_T + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(PAD_T + innerH).toFixed(1)} Z`
      : "";
  const compLinePath = smoothPath(compPoints);

  // Y-axis ticks (5 lines including 0 + top)
  const Y_TICKS = 4;
  const yTickValues = Array.from({ length: Y_TICKS + 1 }, (_, i) => (yMax * i) / Y_TICKS);

  // X-axis ticks (target ~6 across the window)
  const xTickCount = buckets.length >= 30 ? 6 : buckets.length >= 12 ? 5 : Math.min(4, buckets.length);
  const xTickIndices = pickTicks(buckets.length, xTickCount);

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredBucket = hoverIdx !== null ? buckets[hoverIdx] : null;
  const hoveredComp = hoverIdx !== null && compMatched ? compMatched[hoverIdx] : null;

  return (
    <div ref={wrapRef} className="relative w-full">
      <svg
        width={W}
        height={H}
        className={cn(accent)}
        style={{ display: "block" }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={`area-${label}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Y-axis gridlines + labels. Baseline (i === 0) is solid; the rest
            are dashed `2 4` per the reference recipe for a premium read. */}
        {yTickValues.map((v, i) => {
          const y = PAD_T + innerH - (v / yMax) * innerH;
          return (
            <g key={i} className="text-muted-foreground">
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={i === 0 ? "0.3" : "0.1"}
                strokeWidth="1"
                
              />
              <text
                x={PAD_L - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-muted-foreground"
                style={{ fontSize: 10, fontVariantNumeric: "tabular-nums" }}
              >
                {fmtAxis(v, fmt)}
              </text>
            </g>
          );
        })}

        {/* X-axis labels */}
        {xTickIndices.map((i) => {
          const p = points[i];
          if (!p) return null;
          return (
            <text
              key={i}
              x={p.x}
              y={H - 6}
              textAnchor="middle"
              className="fill-muted-foreground"
              style={{ fontSize: 10, fontVariantNumeric: "tabular-nums" }}
            >
              {format(new Date(buckets[i].date), "MMM d")}
            </text>
          );
        })}

        {/* Series draw in once per period (keyed on its dates), never on hover. */}
        <g key={drawKey(buckets)} className="an-draw">
        {/* Prior-period overlay */}
        {compLinePath && (
          <path
            d={compLinePath}
            fill="none"
            stroke="var(--muted-foreground)"
            strokeWidth="1.6"
            strokeOpacity="0.7"
            strokeDasharray="5 5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Main series — area + line. The line gets a Gaussian-blur glow
            filter (reference recipe) for the luminous look. */}
        {areaPath && <path d={areaPath} fill={`url(#area-${label})`} />}
        <path
          d={linePath}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        </g>

        {/* Hover state */}
        {hovered && (
          <>
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={PAD_T}
              y2={PAD_T + innerH}
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="2 3"
              opacity="0.45"
            />
            <circle cx={hovered.x} cy={hovered.y} r="5" fill="currentColor" />
            <circle cx={hovered.x} cy={hovered.y} r="8" fill="currentColor" fillOpacity="0.2" />
          </>
        )}

        {/* Hit zones */}
        {points.map((p, i) => {
          const w = buckets.length > 1 ? innerW / buckets.length : innerW;
          const x = PAD_L + i * stepX - w / 2;
          return (
            <rect
              key={p.iso}
              x={Math.max(PAD_L, x)}
              y={0}
              width={w}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
              className="cursor-crosshair"
            />
          );
        })}
      </svg>

      {hovered && hoveredBucket && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-card/95 backdrop-blur-sm ring-1 ring-border/60 shadow-lg px-3 py-2 z-10 dark:bg-[oklch(0.18_0.05_248)/0.95]"
          style={{
            left: `${(hovered.x / W) * 100}%`,
            top: `calc(${(hovered.y / H) * 100}% - 10px)`,
          }}
        >
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
            {format(new Date(hoveredBucket.date), "EEE, MMM d")}
          </p>
          <p className="text-[15px] font-bold tabular-nums tracking-tight text-foreground leading-tight">
            {fmtTooltip(hoveredBucket.value, fmt)}
          </p>
          {hoveredComp && (
            <p className="text-[11px] tabular-nums text-muted-foreground leading-tight mt-0.5">
              prior: {fmtTooltip(hoveredComp.value, fmt)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Dual-line chart (clicks + impressions on independent y-axes) ─────────────

type DualPoint = { date: string; a: number; b: number };

export function DualLineChart({
  data,
  aLabel,
  bLabel,
  aAccent = "text-[color:var(--an-series)]",
  bAccent = "text-muted-foreground",
  height = 280,
}: {
  data: DualPoint[];
  aLabel: string;
  bLabel: string;
  aAccent?: string;
  bAccent?: string;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [wrapRef, containerW] = useContainerWidth(960);
  if (data.length === 0)
    return (
      <p className="text-[11px] text-muted-foreground py-6 text-center">No data.</p>
    );

  const W = Math.max(320, containerW);
  const H = height;
  const PAD_L = 48;
  const PAD_R = 48;
  const PAD_T = 14;
  const PAD_B = 26;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const aMax = niceCeil(Math.max(...data.map((p) => p.a), 0) || 1);
  const bMax = niceCeil(Math.max(...data.map((p) => p.b), 0) || 1);
  const stepX = data.length > 1 ? innerW / (data.length - 1) : 0;

  const aPoints = data.map((p, i) => ({
    x: PAD_L + i * stepX,
    y: PAD_T + innerH - (p.a / aMax) * innerH,
  }));
  const bPoints = data.map((p, i) => ({
    x: PAD_L + i * stepX,
    y: PAD_T + innerH - (p.b / bMax) * innerH,
  }));

  const aPath = smoothPath(aPoints);
  const bPath = smoothPath(bPoints);

  const Y_TICKS = 4;
  const aTickValues = Array.from({ length: Y_TICKS + 1 }, (_, i) => (aMax * i) / Y_TICKS);
  const bTickValues = Array.from({ length: Y_TICKS + 1 }, (_, i) => (bMax * i) / Y_TICKS);

  const xTickCount = data.length >= 30 ? 6 : data.length >= 12 ? 5 : Math.min(4, data.length);
  const xTickIndices = pickTicks(data.length, xTickCount);

  const hoveredBucket = hoverIdx !== null ? data[hoverIdx] : null;
  const hoveredA = hoverIdx !== null ? aPoints[hoverIdx] : null;
  const hoveredB = hoverIdx !== null ? bPoints[hoverIdx] : null;

  return (
    <div ref={wrapRef} className="relative w-full">
      <div className="flex items-center gap-4 mb-2 text-[10.5px] uppercase tracking-wide text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className={cn("h-1.5 w-2.5 rounded-full bg-current", aAccent)} />
          {aLabel}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={cn("h-1.5 w-2.5 rounded-full bg-current", bAccent)} />
          {bLabel}
        </span>
      </div>
      <svg
        width={W}
        height={H}
        style={{ display: "block" }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
        </defs>
        {/* Gridlines using A scale — baseline solid, the rest dashed `2 4`
            per the reference recipe for a premium read. */}
        {aTickValues.map((v, i) => {
          const y = PAD_T + innerH - (v / aMax) * innerH;
          return (
            <line
              key={`grid-${i}`}
              x1={PAD_L}
              x2={W - PAD_R}
              y1={y}
              y2={y}
              stroke="currentColor"
              strokeOpacity={i === 0 ? "0.35" : "0.10"}
              strokeWidth="1"
              
              className="text-muted-foreground"
            />
          );
        })}

        {/* Left Y-axis labels (A scale) */}
        {aTickValues.map((v, i) => {
          const y = PAD_T + innerH - (v / aMax) * innerH;
          return (
            <text
              key={`a-${i}`}
              x={PAD_L - 6}
              y={y + 3}
              textAnchor="end"
              className={cn("fill-current", aAccent)}
              style={{ fontSize: 10, fontVariantNumeric: "tabular-nums", opacity: 0.85 }}
            >
              {fmtAxis(v)}
            </text>
          );
        })}

        {/* Right Y-axis labels (B scale) */}
        {bTickValues.map((v, i) => {
          const y = PAD_T + innerH - (v / bMax) * innerH;
          return (
            <text
              key={`b-${i}`}
              x={W - PAD_R + 6}
              y={y + 3}
              textAnchor="start"
              className={cn("fill-current", bAccent)}
              style={{ fontSize: 10, fontVariantNumeric: "tabular-nums", opacity: 0.85 }}
            >
              {fmtAxis(v)}
            </text>
          );
        })}

        {/* X-axis labels */}
        {xTickIndices.map((i) => {
          const p = aPoints[i];
          if (!p) return null;
          return (
            <text
              key={`x-${i}`}
              x={p.x}
              y={H - 6}
              textAnchor="middle"
              className="fill-muted-foreground"
              style={{ fontSize: 10, fontVariantNumeric: "tabular-nums" }}
            >
              {format(new Date(data[i].date), "MMM d")}
            </text>
          );
        })}

        {/* Series — B first (background), then A. Both lines get the glow filter. */}
        <g key={drawKey(data)} className="an-draw">
        <g className={bAccent}>
          <path d={bPath} fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="5 5" strokeLinecap="round" />
        </g>
        <g className={aAccent}>
          <path d={aPath} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </g>
        </g>

        {/* Hover guideline + dots on both lines */}
        {hoveredA && hoveredB && (
          <>
            <line
              x1={hoveredA.x}
              x2={hoveredA.x}
              y1={PAD_T}
              y2={PAD_T + innerH}
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="2 3"
              opacity="0.4"
              className="text-muted-foreground"
            />
            <circle cx={hoveredA.x} cy={hoveredA.y} r="4" className={cn("fill-current", aAccent)} />
            <circle cx={hoveredB.x} cy={hoveredB.y} r="4" className={cn("fill-current", bAccent)} />
          </>
        )}

        {/* Hit zones */}
        {data.map((p, i) => {
          const w = data.length > 1 ? innerW / data.length : innerW;
          const x = PAD_L + i * stepX - w / 2;
          return (
            <rect
              key={p.date}
              x={Math.max(PAD_L, x)}
              y={0}
              width={w}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
              className="cursor-crosshair"
            />
          );
        })}
      </svg>

      {hoveredBucket && hoveredA && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-card/95 backdrop-blur-sm ring-1 ring-border/60 shadow-lg px-3 py-2 z-10 dark:bg-[oklch(0.18_0.05_248)/0.95] min-w-[140px]"
          style={{
            left: `${(hoveredA.x / W) * 100}%`,
            top: `calc(${(hoveredA.y / H) * 100}% - 10px)`,
          }}
        >
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium mb-0.5">
            {format(new Date(hoveredBucket.date), "EEE, MMM d")}
          </p>
          <p className="text-[12px] font-semibold tabular-nums">
            <span className={aAccent}>● </span>
            {aLabel}: {fmtTooltip(hoveredBucket.a)}
          </p>
          <p className="text-[12px] font-semibold tabular-nums">
            <span className={bAccent}>● </span>
            {bLabel}: {fmtTooltip(hoveredBucket.b)}
          </p>
        </div>
      )}
    </div>
  );
}

// ── Donut chart for categorical share ─────────────────────────────────────────

// One ladder of the series colour for every accent (agencyseo.ai look: red is the only data
// colour). Built from --an-series, so the client report's accent (which sets it) recolours it.
// `accent` is kept for API compatibility.
const SERIES_LADDER = [
  "var(--an-series)",
  "color-mix(in srgb, var(--an-series) 58%, white)",
  "color-mix(in srgb, var(--an-series) 28%, white)",
  "color-mix(in srgb, var(--an-series) 78%, black)",
  "color-mix(in srgb, var(--an-series) 18%, white)",
  "var(--an-grey)",
];
const DONUT_LADDERS: Record<DonutAccent, string[]> = {
  primary: SERIES_LADDER,
  emerald: SERIES_LADDER,
  amber: SERIES_LADDER,
  rose: SERIES_LADDER,
  sky: SERIES_LADDER,
};

export type DonutAccent = "primary" | "emerald" | "amber" | "rose" | "sky";

export function ShareDonut({
  data,
  unit = "items",
  accent = "primary",
  format: valueFormat = "number",
}: {
  data: { label: string; value: number }[];
  unit?: string;
  accent?: DonutAccent;
  /** "money" shows dollars in the centre and the legend. */
  format?: "number" | "money";
}) {
  const money = valueFormat === "money";
  const palette = DONUT_LADDERS[accent];
  const total = data.reduce((s, r) => s + r.value, 0);
  if (total === 0)
    return (
      <p className="text-[11px] text-muted-foreground py-3 text-center">No data.</p>
    );

  const visible = data.slice(0, 10);
  const visibleTotal = visible.reduce((s, r) => s + r.value, 0);
  const otherTotal = total - visibleTotal;
  const series =
    otherTotal > 0
      ? [...visible, { label: "Other", value: otherTotal }]
      : visible;

  const R = 38;
  const r = 24;
  const C = 50;
  const prefix = series.reduce<number[]>((acc, s) => {
    acc.push((acc[acc.length - 1] ?? 0) + s.value);
    return acc;
  }, []);
  const arcs = series.map((s, i) => {
    const startSum = i === 0 ? 0 : prefix[i - 1];
    const endSum = prefix[i];
    const start = startSum / total;
    const end = endSum / total;
    // Single-slice (100%) renders as a complete annular ring using even-odd
    // fill rule — the arc-based path collapses to a line when start ≈ end.
    if (series.length === 1 && Math.abs(end - start - 1) < 1e-6) {
      const ring = `M ${C - R},${C} a ${R},${R} 0 1,0 ${2 * R},0 a ${R},${R} 0 1,0 ${-2 * R},0 M ${C - r},${C} a ${r},${r} 0 1,0 ${2 * r},0 a ${r},${r} 0 1,0 ${-2 * r},0`;
      return {
        path: ring,
        color: palette[0],
        label: s.label,
        value: s.value,
        evenOdd: true,
      };
    }
    const a0 = start * Math.PI * 2 - Math.PI / 2;
    const a1 = end * Math.PI * 2 - Math.PI / 2;
    const x0 = C + R * Math.cos(a0);
    const y0 = C + R * Math.sin(a0);
    const x1 = C + R * Math.cos(a1);
    const y1 = C + R * Math.sin(a1);
    const xi0 = C + r * Math.cos(a0);
    const yi0 = C + r * Math.sin(a0);
    const xi1 = C + r * Math.cos(a1);
    const yi1 = C + r * Math.sin(a1);
    const large = end - start > 0.5 ? 1 : 0;
    const path = `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L ${xi1.toFixed(2)} ${yi1.toFixed(2)} A ${r} ${r} 0 ${large} 0 ${xi0.toFixed(2)} ${yi0.toFixed(2)} Z`;
    return { path, color: palette[i % palette.length], label: s.label, value: s.value, evenOdd: false };
  });

  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="an-pop h-[120px] w-[120px] shrink-0">
        {arcs.map((a, i) => (
          <path
            key={i}
            d={a.path}
            style={{ fill: a.color }}
            stroke="var(--card)"
            strokeWidth="0.5"
            fillRule={a.evenOdd ? "evenodd" : undefined}
          />
        ))}
        <text
          x="50"
          y="48"
          textAnchor="middle"
          className="fill-foreground"
          style={{ fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
        >
          {(money ? "$" : "") + new Intl.NumberFormat("en-US", { notation: "compact" }).format(total)}
        </text>
        <text
          x="50"
          y="60"
          textAnchor="middle"
          className="fill-muted-foreground"
          style={{ fontSize: 6, letterSpacing: "0.08em", textTransform: "uppercase" }}
        >
          {unit}
        </text>
      </svg>
      <ul className="flex-1 space-y-1.5 min-w-0">
        {arcs.map((a, i) => {
          const pct = (a.value / total) * 100;
          return (
            <li key={i} className="flex items-center gap-2 text-[12px] min-w-0">
              <span
                className="h-2 w-2 rounded-sm shrink-0"
                style={{ background: a.color }}
              />
              <span className="truncate text-foreground/85 flex-1" title={a.label}>
                {a.label}
              </span>
              <span className="tabular-nums font-semibold shrink-0">
                {(money ? "$" : "") + new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(a.value)}
              </span>
              <span className="tabular-nums text-muted-foreground text-[10.5px] shrink-0 w-9 text-right">
                {pct.toFixed(0)}%
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── Radial score gauge (PageSpeed-style) ──────────────────────────────────────
// A circular progress ring: faint track + a colored arc proportional to
// value/max, with the value + label centered. Arc animates in on mount and
// snaps instantly under prefers-reduced-motion.
export function ScoreGauge({
  value,
  max = 100,
  label,
  display,
  color = "var(--accent, #64748B)",
  size = 148,
  stroke = 9,
}: {
  value: number;
  max?: number;
  label?: string;
  /** Overrides the centered text (e.g. "514" for a 0–1000 rank). */
  display?: string;
  color?: string;
  size?: number;
  stroke?: number;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const R = 50 - stroke / 2;
  const C = 2 * Math.PI * R;
  const offset = mounted ? C * (1 - frac) : C;

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label ?? "score"}: ${display ?? value} of ${max}`}
    >
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="var(--border, rgba(220,226,222,0.14))"
          strokeOpacity={0.5}
          strokeWidth={stroke}
        />
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={offset}
          className="motion-reduce:!transition-none"
          style={{
            transition: "stroke-dashoffset 800ms var(--an-ease-out)",
            filter: `drop-shadow(0 0 4px ${color}55)`,
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="text-[30px] font-semibold leading-none tabular-nums"
          style={{ color }}
        >
          {display ?? value}
        </span>
        {label && (
          <span className="mt-1 text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            {label}
          </span>
        )}
      </div>
    </div>
  );
}
