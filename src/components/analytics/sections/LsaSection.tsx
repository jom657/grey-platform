import { MapPin } from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  BarRow,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtNum,
  fmtPct,
} from "../primitives";
import { LsaKpiPanel } from "./LsaKpiPanel";
import type { LsaSection as LsaSectionData } from "@/lib/magnet/detailed-types";

export function LsaSection({ data }: { data: LsaSectionData }) {
  const s = data.summary;
  const p = data.priorSummary;
  const byTypeMax = Math.max(...data.byType.map((r) => r.count), 1);
  const byStatusMax = Math.max(...data.byStatus.map((r) => r.count), 1);

  return (
    <AnalyticsCard accent="emerald" variant="container" className="scroll-mt-24">
      <SectionHeader
        icon={MapPin}
        title="Local Service Ads"
        subtitle="Leads & messages from Google LSA"
      />

      {data.customerIds.length > 0 && (
        <LsaKpiPanel customerIds={data.customerIds} />
      )}

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile label="Total leads" accent="emerald" value={fmtNum(s.total)} prior={p ? fmtNum(p.total) : undefined} currentRaw={s.total} priorRaw={p?.total} />
          <MetricTile label="Charged" accent="emerald" value={fmtNum(s.charged)} prior={p ? fmtNum(p.charged) : undefined} currentRaw={s.charged} priorRaw={p?.charged} hint={fmtPct(s.chargedRate)} />
          <MetricTile label="Not charged" accent="rose" value={fmtNum(s.notCharged)} prior={p ? fmtNum(p.notCharged) : undefined} currentRaw={s.notCharged} priorRaw={p?.notCharged} positiveIsGood={false} />
          <MetricTile label="Charged rate" accent="emerald" value={fmtPct(s.chargedRate)} prior={p ? fmtPct(p.chargedRate) : undefined} currentRaw={s.chargedRate} priorRaw={p?.chargedRate} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily leads"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtNum(s.total)}</span></>}
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.count }))}
            comparison={data.dailyPrior}
            accent="text-emerald-500"
            label="lsa-daily"
          />
        </Subsection>
      )}

      <Subsection label="Breakdowns">
        <div className="grid gap-4 lg:grid-cols-3 items-start">
          <div className="flex flex-col gap-2 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Charged status
            </p>
            <ShareDonut
              data={data.byCharged.map((r) => ({ label: r.lead_charged, value: r.count }))}
              unit="leads"
              accent="emerald"
            />
          </div>
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By lead type
            </p>
            <div className="space-y-2">
              {data.byType.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byType.map((r) => (
                  <BarRow
                    key={r.lead_type}
                    label={r.lead_type}
                    value={r.count}
                    pct={r.count / byTypeMax}
                    barClass="bg-gradient-to-r from-emerald-500/40 to-emerald-500"
                  />
                ))
              )}
            </div>
          </div>
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By status
            </p>
            <div className="space-y-2">
              {data.byStatus.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byStatus.map((r) => (
                  <BarRow
                    key={r.lead_status}
                    label={r.lead_status}
                    value={r.count}
                    pct={r.count / byStatusMax}
                    barClass="bg-gradient-to-r from-emerald-500/30 to-emerald-500/80"
                  />
                ))
              )}
            </div>
          </div>
        </div>
      </Subsection>

      <Subsection label="Recent lead messages">
        <AnalyticsDataTable
          rows={data.recentMessages}
          emptyMessage="No LSA lead messages in this window."
          columns={[
            {
              key: "date",
              header: "Date",
              render: (r) => (
                <span className="text-muted-foreground tabular-nums">
                  {r.date.replace("T", " ").slice(0, 16)}
                </span>
              ),
            },
            { key: "lead", header: "Lead", render: (r) => <span className="font-medium">{r.lead}</span> },
            {
              key: "message",
              header: "Message",
              render: (r) => (
                <span className="text-foreground/80 line-clamp-2 max-w-[420px] inline-block" title={r.message_text}>
                  {r.message_text || "—"}
                </span>
              ),
            },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
