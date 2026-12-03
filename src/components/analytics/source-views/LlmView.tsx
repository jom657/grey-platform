"use client";

// LLM Traffic per-source view. Layout:
//   1. Headline KPIs — 4-col grid
//   2. Daily LLM Referrals chart
//   3. By Source BarList card

import { Sparkles } from "lucide-react";
import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  SourceKpiCard,
  SectionTitle,
  BarList,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { LlmTrafficSection as LlmData } from "@/lib/analytics/detailed-types";

export function LlmView({
  data,
  meta,
  scopeLabel,
}: {
  data: LlmData;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const s = data.summary;
  const p = data.priorSummary;
  const accent = "var(--c-llm, #f59e0b)";

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <SectionTitle
        title="Headline metrics"
        subtitle="vs equal-length prior period"
        right={
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border"
            style={{
              background: "color-mix(in oklab, #f59e0b 14%, transparent)",
              borderColor: "color-mix(in oklab, #f59e0b 30%, var(--line, rgba(220,226,222,0.12)))",
              color: "#f59e0b",
            }}
          >
            <Sparkles className="h-3 w-3" />
            Emerging surface
          </span>
        }
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard
          label="Sessions"
          value={fmtNum(s.sessions)}
          context={p ? `vs ${fmtNum(p.sessions)} prior` : undefined}
          current={s.sessions}
          prior={p?.sessions}
        />
        <SourceKpiCard
          label="Total users"
          value={fmtNum(s.totalUsers)}
          context={p ? `vs ${fmtNum(p.totalUsers)} prior` : undefined}
          current={s.totalUsers}
          prior={p?.totalUsers}
        />
        <SourceKpiCard
          label="Engagement rate"
          value={fmtPct(s.engagementRate, 1)}
          context={
            p ? `vs ${fmtPct(p.engagementRate, 1)} prior` : undefined
          }
          current={s.engagementRate}
          prior={p?.engagementRate}
        />
        <SourceKpiCard
          label="Events"
          value={fmtNum(s.eventCount)}
          context={p ? `vs ${fmtNum(p.eventCount)} prior` : undefined}
          current={s.eventCount}
          prior={p?.eventCount}
        />
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily LLM referrals"
          subtitle="Sessions arriving from ChatGPT, Perplexity, Gemini, Claude, and other AI assistants"
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.sessions }))}
            accent="text-amber-500"
            label="llm-daily"
            height={260}
          />
        </ChartCard>
      )}

      <ChartCard title="By source" subtitle="Sessions per AI assistant">
        <BarList
          data={data.bySource.map((r) => ({
            label: r.source,
            value: r.sessions,
          }))}
          color={accent}
        />
      </ChartCard>
    </div>
  );
}
