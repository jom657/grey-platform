"use client";

// Shared "what does this mean?" banner for the on-demand analytics tabs. Turns
// raw numbers into a read — good / needs-attention / poor — with a recommendation.

import type { ReactNode } from "react";

export type InsightTone = "good" | "warn" | "bad" | "info";

const TONE: Record<InsightTone, { color: string; mark: string }> = {
  good: { color: "var(--pos, #36d399)", mark: "✓" },
  warn: { color: "var(--warn, #fbbf24)", mark: "!" },
  bad: { color: "var(--neg, #f87171)", mark: "!" },
  info: { color: "var(--accent, #F40300)", mark: "i" },
};

export function InsightBanner({
  tone,
  title,
  children,
}: {
  tone: InsightTone;
  /** Short verdict, e.g. "Solid link profile" / "Not visible in AI answers". */
  title?: string;
  children: ReactNode;
}) {
  const t = TONE[tone];
  return (
    <div
      className="flex items-start gap-3 rounded-2xl border px-4 py-3.5"
      style={{
        borderColor: `color-mix(in oklab, ${t.color} 26%, transparent)`,
        background: `color-mix(in oklab, ${t.color} 6%, transparent)`,
      }}
    >
      <span
        className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
        style={{
          color: t.color,
          background: `color-mix(in oklab, ${t.color} 16%, transparent)`,
        }}
      >
        {t.mark}
      </span>
      <div className="text-[12.5px] leading-relaxed">
        {title && (
          <span className="font-semibold" style={{ color: t.color }}>
            {title}.{" "}
          </span>
        )}
        <span className="text-foreground/80">{children}</span>
      </div>
    </div>
  );
}
