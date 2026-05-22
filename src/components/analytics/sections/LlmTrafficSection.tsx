import { Bot } from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { DualLineChart, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtNum,
  fmtPct,
} from "../primitives";
import type { LlmTrafficSection as LlmTrafficSectionData } from "@/lib/magnet/detailed-types";

/**
 * GA-derived report on traffic from AI assistants (ChatGPT, Perplexity,
 * Gemini, Claude, etc.) — matched against `source_medium` by ILIKE patterns
 * defined in `detailed-queries.ts`. Renders alongside the standard GA
 * section because this audience is rapidly becoming a meaningful slice of
 * organic traffic for many clients.
 */
export function LlmTrafficSection({ data }: { data: LlmTrafficSectionData }) {
  const s = data.summary;
  const p = data.priorSummary;

  // Sessions-vs-Events dual line.
  const dual = data.daily.map((d) => ({
    date: d.date,
    a: d.sessions,
    b: d.event_count,
  }));

  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        icon={Bot}
        title="LLM Traffic"
        subtitle="Visitors arriving via ChatGPT, Perplexity, Gemini, and other AI assistants"
        iconClass="bg-primary/12 text-primary ring-primary/25"
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile
            label="Sessions"
            accent="primary"
            value={fmtNum(s.sessions)}
            prior={p ? fmtNum(p.sessions) : undefined}
            currentRaw={s.sessions}
            priorRaw={p?.sessions}
          />
          <MetricTile
            label="Total users"
            accent="sky"
            value={fmtNum(s.totalUsers)}
            prior={p ? fmtNum(p.totalUsers) : undefined}
            currentRaw={s.totalUsers}
            priorRaw={p?.totalUsers}
          />
          <MetricTile
            label="Engagement rate"
            accent="emerald"
            value={fmtPct(s.engagementRate, 1)}
            prior={p ? fmtPct(p.engagementRate, 1) : undefined}
            currentRaw={s.engagementRate}
            priorRaw={p?.engagementRate}
          />
          <MetricTile
            label="Events"
            accent="amber"
            value={fmtNum(s.eventCount)}
            prior={p ? fmtNum(p.eventCount) : undefined}
            currentRaw={s.eventCount}
            priorRaw={p?.eventCount}
          />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Sessions vs events"
          hint={
            <>
              <span className="inline-block h-2 w-2 rounded-full bg-primary mr-1.5" />
              Sessions
              <span className="ml-3 inline-block h-2 w-2 rounded-full bg-amber-500 mr-1.5" />
              Events
            </>
          }
        >
          <DualLineChart
            data={dual}
            aLabel="Sessions"
            bLabel="Events"
            aAccent="text-primary"
            bAccent="text-amber-500"
            height={260}
          />
        </Subsection>
      )}

      {data.bySource.length > 0 && (
        <Subsection label="By AI source">
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <div className="analytics-subcard p-3.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground mb-3">
                Share of sessions
              </p>
              <ShareDonut
                accent="primary"
                data={data.bySource.slice(0, 8).map((r) => ({
                  label: r.source,
                  value: r.sessions,
                }))}
              />
            </div>
            <AnalyticsDataTable
              rows={data.bySource}
              maxHeight={280}
              columns={[
                {
                  key: "source",
                  header: "Source",
                  render: (r) => (
                    <span className="font-medium truncate inline-block max-w-[200px]">
                      {r.source}
                    </span>
                  ),
                },
                {
                  key: "sessions",
                  header: "Sessions",
                  align: "right",
                  render: (r) => <MetricCell value={r.sessions} prior={r.sessionsPrior} format="number" />,
                },
                {
                  key: "users",
                  header: "Users",
                  align: "right",
                  render: (r) => <MetricCell value={r.totalUsers} prior={r.totalUsersPrior} format="number" />,
                },
                {
                  key: "events",
                  header: "Events",
                  align: "right",
                  render: (r) => <MetricCell value={r.eventCount} prior={r.eventCountPrior} format="number" />,
                },
              ]}
            />
          </div>
        </Subsection>
      )}

      <Subsection label="Top pages by LLM source">
        <AnalyticsDataTable
          rows={data.byPage}
          maxHeight={420}
          emptyMessage="No LLM-attributed pageviews in this window."
          columns={[
            {
              key: "page_title",
              header: "Page Title",
              render: (r) => (
                <span
                  title={r.pageTitle}
                  className="font-medium truncate inline-block max-w-[280px]"
                >
                  {r.pageTitle}
                </span>
              ),
            },
            {
              key: "source",
              header: "Source",
              render: (r) => (
                <span className="text-muted-foreground/85">{r.source}</span>
              ),
            },
            {
              key: "sessions",
              header: "Sessions",
              align: "right",
              render: (r) => <MetricCell value={r.sessions} prior={r.sessionsPrior} format="number" />,
            },
            {
              key: "users",
              header: "Users",
              align: "right",
              render: (r) => <MetricCell value={r.totalUsers} prior={r.totalUsersPrior} format="number" />,
            },
            {
              key: "eng",
              header: "Eng. rate",
              align: "right",
              render: (r) => <MetricCell value={r.engagementRate} prior={r.engagementRatePrior} format="pct" digits={1} />,
            },
            {
              key: "events",
              header: "Events",
              align: "right",
              render: (r) => <MetricCell value={r.eventCount} prior={r.eventCountPrior} format="number" />,
            },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
