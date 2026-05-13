"use client";

import { useState } from "react";
import { format } from "date-fns";

type Bucket = { date: string; count: number };

const W = 480;
const H = 90;
const PAD_X = 8;
const PAD_Y = 8;

export function LeadsSparkline({ buckets }: { buckets: Bucket[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;
  const max = Math.max(...buckets.map((b) => b.count), 1);
  const stepX = buckets.length > 1 ? innerW / (buckets.length - 1) : 0;

  const points = buckets.map((b, i) => ({
    x: PAD_X + i * stepX,
    y: PAD_Y + innerH - (b.count / max) * innerH,
    count: b.count,
    iso: b.date,
  }));

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${H} L ${points[0].x.toFixed(1)} ${H} Z`
      : "";

  const tickIndices =
    buckets.length >= 3
      ? [0, Math.floor(buckets.length / 2), buckets.length - 1]
      : [0, buckets.length - 1].filter((i) => i >= 0);

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredBucket = hoverIdx !== null ? buckets[hoverIdx] : null;

  if (buckets.length === 0) {
    return (
      <div className="text-[11px] text-muted-foreground py-4 text-center">
        No data
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="w-full h-[90px] text-primary"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="leads-spark-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>

          {areaPath && <path d={areaPath} fill="url(#leads-spark-area)" />}
          <path
            d={linePath}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {hovered && (
            <>
              <line
                x1={hovered.x}
                x2={hovered.x}
                y1={PAD_Y}
                y2={H - PAD_Y}
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="2 3"
                opacity="0.4"
              />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r="4"
                fill="currentColor"
                className="drop-shadow-md"
              />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r="6"
                fill="currentColor"
                fillOpacity="0.2"
              />
            </>
          )}

          {!hovered && points.length > 0 && (
            <circle
              cx={points[points.length - 1].x}
              cy={points[points.length - 1].y}
              r="2.5"
              fill="currentColor"
            />
          )}

          {points.map((p, i) => {
            const w = buckets.length > 1 ? innerW / buckets.length : innerW;
            const x = PAD_X + i * stepX - w / 2;
            return (
              <rect
                key={p.iso}
                x={Math.max(0, x)}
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
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-card/95 backdrop-blur-sm ring-1 ring-border/60 shadow-lg px-2.5 py-1.5 z-10 dark:bg-[oklch(0.18_0.05_248)/0.95]"
            style={{
              left: `${(hovered.x / W) * 100}%`,
              top: `calc(${(hovered.y / H) * 100}% - 8px)`,
            }}
          >
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
              {format(new Date(hoveredBucket.date), "EEE, MMM d")}
            </p>
            <p className="text-[15px] font-bold tabular-nums tracking-tight text-foreground leading-tight">
              {hoveredBucket.count}{" "}
              <span className="text-[10.5px] font-medium text-muted-foreground">
                lead{hoveredBucket.count === 1 ? "" : "s"}
              </span>
            </p>
          </div>
        )}
      </div>

      <div className="relative h-3.5 -mt-1">
        {tickIndices.map((i) => (
          <span
            key={i}
            className="absolute text-[10px] text-muted-foreground tabular-nums -translate-x-1/2"
            style={{ left: `${(points[i].x / W) * 100}%` }}
          >
            {format(new Date(buckets[i].date), "MMM d")}
          </span>
        ))}
      </div>
    </div>
  );
}
