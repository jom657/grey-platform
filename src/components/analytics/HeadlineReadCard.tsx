"use client";

// "Headline read" card from the design handoff. Shows the AI summary
// paragraph plus two action buttons. Sits to the left of PerformanceScores
// in the Overall Analysis section.

import { Bot, ExternalLink, Inbox } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import type { OverallAnalysis } from "@/lib/analytics/analysis-types";

export function HeadlineReadCard({
  analysis,
}: {
  analysis: OverallAnalysis;
}) {
  // Build the headline paragraph from the first 1-2 narrative bullets.
  // Falls back to a generic line when there's no analysis content.
  const lead = analysis.bullets
    .slice(0, 2)
    .map((b) => b.text)
    .join(" ");
  const summary =
    lead ||
    `Across ${analysis.clientsEvaluated} active client${analysis.clientsEvaluated === 1 ? "" : "s"}, performance is being tracked across all channels.`;

  return (
    <AnalyticsCard variant="container" className="!p-0 h-full flex flex-col">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border/40">
        <div>
          <h3
            className="text-[13px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            Headline read
          </h3>
          <p
            className="text-[11.5px] mt-1"
            style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
          >
            Auto-generated · SEO-weighted period-over-period
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground">
          <Bot className="h-3 w-3" />
          AI
        </span>
      </div>
      <div className="flex-1 px-5 py-4 flex flex-col">
        <p
          className="text-[14px] leading-[1.65] m-0 flex-1"
          style={{ color: "var(--text-1, hsl(220 14% 78%))" }}
        >
          {summary}
        </p>
        <div className="flex gap-2 mt-5">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 h-8 text-[12.5px] font-medium text-foreground/85 hover:text-foreground hover:bg-card/40 transition-colors"
          >
            <Inbox className="h-3.5 w-3.5" />
            Share with team
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg px-3 h-8 text-[12.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-card/40 transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open full report
          </button>
        </div>
      </div>
    </AnalyticsCard>
  );
}
