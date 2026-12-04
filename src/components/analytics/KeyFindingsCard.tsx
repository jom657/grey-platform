"use client";

// 4-column strip of tone-coded "Key findings" cells. Maps narrative bullets
// to one of four tones: positive / negative / warning / info. Each cell
// shows a small tinted icon chip, a bold title, and a 2-line detail.

import { ArrowDownRight, ArrowUpRight, Sparkles } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import type {
  NarrativeBullet,
  NarrativeTone,
} from "@/lib/analytics/analysis-types";

type ToneSpec = {
  bg: string;
  color: string;
  Icon: React.ComponentType<{ className?: string }>;
};

const TONE: Record<NarrativeTone | "warn", ToneSpec> = {
  positive: {
    bg: "var(--pos-soft, rgba(54,211,153,0.12))",
    color: "var(--pos, #36d399)",
    Icon: ArrowUpRight,
  },
  negative: {
    bg: "var(--neg-soft, rgba(248,113,113,0.12))",
    color: "var(--neg, #f87171)",
    Icon: ArrowDownRight,
  },
  warn: {
    bg: "var(--warn-soft, rgba(251,191,36,0.12))",
    color: "var(--warn, #fbbf24)",
    Icon: ArrowDownRight,
  },
  neutral: {
    bg: "var(--accent-soft, rgba(100,116,139,0.12))",
    color: "var(--accent, #64748B)",
    Icon: Sparkles,
  },
};

export function KeyFindingsCard({
  bullets,
}: {
  bullets: NarrativeBullet[];
}) {
  if (bullets.length === 0) return null;
  // Cap at 4 cells; the reference design has 4 columns.
  const cells = bullets.slice(0, 4);

  return (
    <AnalyticsCard variant="container" className="!p-0">
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border/40">
        <h3
          className="text-[13px] font-semibold uppercase tracking-[0.06em]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          Key findings
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground">
          {cells.length} signal{cells.length === 1 ? "" : "s"}
        </span>
      </div>
      <div
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))`,
        }}
      >
        {cells.map((b, i) => {
          const t = TONE[b.tone] ?? TONE.neutral;
          const Icon = t.Icon;
          return (
            <div
              key={i}
              className="px-5 py-4"
              style={{
                borderRight:
                  i < cells.length - 1
                    ? "1px solid var(--line, rgba(220, 226, 222, 0.10))"
                    : "none",
              }}
            >
              <span
                className="inline-flex items-center justify-center h-[26px] w-[26px] rounded-[7px] mb-2.5"
                style={{ background: t.bg, color: t.color }}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <p
                className="text-[10.5px] font-semibold uppercase tracking-[0.12em] mb-1.5"
                style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
              >
                {b.label}
              </p>
              <p
                className="text-[12.5px] leading-[1.55]"
                style={{ color: "var(--text-1, hsl(220 14% 78%))" }}
              >
                {b.text}
              </p>
            </div>
          );
        })}
      </div>
    </AnalyticsCard>
  );
}
