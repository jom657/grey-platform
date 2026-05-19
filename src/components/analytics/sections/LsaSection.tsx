import { MapPin } from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  BarRow,
  SUBCARD_CHROME,
  SectionHeader,
  Subsection,
  fmtNum,
} from "../primitives";
import { LsaKpiPanel } from "./LsaKpiPanel";
import type { LsaSection as LsaSectionData } from "@/lib/magnet/detailed-types";

/** Strip Google taxonomy prefixes ("gcid:", "xcat:") and replace underscores
 *  so service / category IDs read as plain text. */
function humanizeId(raw: string): string {
  return raw.replace(/^(gcid:|xcat:)/i, "").replace(/_/g, " ");
}

function ChannelBadge({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const upper = value.toUpperCase();
  const isPhone = upper.includes("PHONE") || upper === "PHONE_CALL";
  const cls = isPhone
    ? "bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/25"
    : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-[1px] text-[10.5px] font-medium ring-1 ring-inset ${cls}`}
    >
      {upper.replace(/_/g, " ")}
    </span>
  );
}

export function LsaSection({ data }: { data: LsaSectionData }) {
  const s = data.summary;
  const byTypeMax = Math.max(...data.byType.map((r) => r.count), 1);
  const byStatusMax = Math.max(...data.byStatus.map((r) => r.count), 1);
  const byCreditMax = Math.max(...data.byCreditState.map((r) => r.count), 1);
  const byServiceMax = Math.max(...data.byService.map((r) => r.count), 1);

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

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily leads"
          hint={
            <>
              Total:{" "}
              <span className="font-semibold text-foreground/80 tabular-nums">
                {fmtNum(s.total)}
              </span>
            </>
          }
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 items-start">
          {/* By lead type */}
          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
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
                    label={r.lead_type.replace(/_/g, " ")}
                    value={r.count}
                    pct={r.count / byTypeMax}
                    barClass="bg-gradient-to-r from-emerald-500/40 to-emerald-500"
                  />
                ))
              )}
            </div>
          </div>

          {/* By status */}
          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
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
                    label={r.lead_status.replace(/_/g, " ")}
                    value={r.count}
                    pct={r.count / byStatusMax}
                    barClass="bg-gradient-to-r from-emerald-500/30 to-emerald-500/80"
                  />
                ))
              )}
            </div>
          </div>

          {/* By credit decision (NEW) */}
          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Credit decision
            </p>
            <div className="space-y-2">
              {data.byCreditState.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byCreditState.map((r) => (
                  <BarRow
                    key={r.credit_state}
                    label={r.credit_state.replace(/_/g, " ")}
                    value={r.count}
                    pct={r.count / byCreditMax}
                    barClass="bg-gradient-to-r from-amber-500/40 to-amber-500"
                  />
                ))
              )}
            </div>
          </div>

          {/* Top services (NEW) */}
          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top services
            </p>
            <div className="space-y-2">
              {data.byService.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byService.map((r) => (
                  <BarRow
                    key={r.service_id}
                    label={humanizeId(r.service_id)}
                    value={r.count}
                    pct={r.count / byServiceMax}
                    barClass="bg-gradient-to-r from-primary/30 to-primary/80"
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
            {
              key: "customer_id",
              header: "Customer ID",
              render: (r) => (
                <span className="font-mono text-[12px] text-foreground/80">
                  #{r.customer_id}
                </span>
              ),
            },
            {
              key: "channel",
              header: "Channel",
              render: (r) => <ChannelBadge value={r.channel} />,
            },
            {
              key: "message",
              header: "Message",
              render: (r) => (
                <span
                  className="text-foreground/80 line-clamp-2 max-w-[420px] inline-block"
                  title={r.message_text}
                >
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
