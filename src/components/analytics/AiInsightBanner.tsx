"use client";

// Gradient-tinted banner that surfaces the headline narrative bullet from
// OverallAnalysis. Sits at the top of the Overview body when we have any
// analysis result. Mirrors the reference's `.insight` recipe — accent-line
// border + sparkles glyph + ghost "Read more" CTA that scrolls to the
// full Overall analysis section.

import { Sparkles, ChevronRight } from "lucide-react";
import type { OverallAnalysis } from "@/lib/analytics/analysis-types";

export function AiInsightBanner({
  analysis,
}: {
  analysis: OverallAnalysis;
}) {
  // Headline = first bullet, falling back to a generic line.
  const lead = analysis.bullets[0];
  const summary = lead
    ? lead.text
    : `Evaluated ${analysis.clientsEvaluated} active client${analysis.clientsEvaluated === 1 ? "" : "s"} this period.`;
  const eyebrow = `SEO-weighted period-over-period · ${analysis.clientsEvaluated} active client${analysis.clientsEvaluated === 1 ? "" : "s"}`;

  return (
    <div
      className="rounded-[12px] border px-4 py-3.5 flex items-center gap-3.5"
      style={{
        background:
          "linear-gradient(90deg, rgba(76, 201, 240, 0.06), rgba(183, 148, 246, 0.04))",
        borderColor: "var(--accent-line, rgba(24, 207, 227, 0.28))",
      }}
    >
      <span
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        style={{
          background: "var(--accent-soft, rgba(24, 207, 227, 0.12))",
          color: "var(--accent, #18cfe3)",
        }}
      >
        <Sparkles className="h-[15px] w-[15px]" />
      </span>
      <div className="flex-1 min-w-0">
        <p
          className="text-[12.5px] font-semibold"
          style={{ color: "var(--text-0, currentColor)" }}
        >
          {eyebrow}
        </p>
        <p className="text-[12.5px] text-muted-foreground mt-0.5 line-clamp-2">
          {summary}
        </p>
      </div>
      <a
        href="#overall-analysis"
        className="inline-flex items-center gap-1.5 rounded-lg px-3 h-8 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-card/40 transition-colors whitespace-nowrap"
      >
        Read more
        <ChevronRight className="h-3 w-3" />
      </a>
    </div>
  );
}
