"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertCircle, RefreshCw, Star } from "lucide-react";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import {
  getLsaKpis,
  getLsaSubsections,
  type LsaKpisResult,
  type LsaSubsectionsResult,
} from "@/actions/lsa";
import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  BarRow,
  MetricTile,
  SectionHeader,
  SUBCARD_CHROME,
  Subsection,
  fmtDecimal,
  fmtMoney,
  fmtNum,
} from "../primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LsaSection as LsaSectionData } from "@/lib/magnet/detailed-types";

// ── Helpers ───────────────────────────────────────────────────────────

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
function firstOfMonthIso(): string {
  const d = new Date();
  d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}
/** Strip Google taxonomy prefixes and replace underscores. */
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

// ── Component ─────────────────────────────────────────────────────────

export function LsaSection({ data }: { data: LsaSectionData }) {
  const customerIds = data.customerIds;
  const hasApi = customerIds.length > 0;
  const showSingleAccount = customerIds.length === 1;

  // Shared date / account state drives BOTH the live API tiles and the
  // magnet-DB sub-cards below. Initial render uses SSR `data`; once the
  // user touches Filter we refetch both sources for the chosen range.
  const [startDate, setStartDate] = useState<string>(() => firstOfMonthIso());
  const [endDate, setEndDate] = useState<string>(() => todayIso());
  const [mode, setMode] = useState<string>("all");

  const [kpiData, setKpiData] = useState<LsaKpisResult | null>(null);
  const [subData, setSubData] = useState<LsaSubsectionsResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Display data: prefer freshly fetched, fall back to SSR initial data.
  const display: Omit<LsaSectionData, "customerIds"> = subData
    ? { ...subData, priorSummary: undefined, dailyPrior: undefined }
    : data;

  const load = (opts?: { bypassCache?: boolean }) => {
    setLoadError(null);
    startTransition(async () => {
      try {
        const [kpis, subs] = await Promise.all([
          hasApi
            ? getLsaKpis({
                customerIds,
                startDate,
                endDate,
                mode,
                bypassCache: opts?.bypassCache,
              })
            : Promise.resolve(null),
          getLsaSubsections({ customerIds, startDate, endDate }),
        ]);
        if (kpis) setKpiData(kpis);
        setSubData(subs);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Failed to load LSA data");
      }
    });
  };

  // Initial KPI fetch + re-fetch when account mode changes (date changes
  // require an explicit Filter click so the user can pick start AND end
  // without two intermediate refetches).
  useEffect(() => {
    if (hasApi) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const kpis = kpiData?.configured ? kpiData.kpis : null;
  const showReviews = !!(kpis && (kpis.totalReviews > 0 || kpis.averageRating > 0));
  const notConfigured = !!(hasApi && kpiData && !kpiData.configured);

  const byTypeMax = Math.max(...display.byType.map((r) => r.count), 1);
  const byStatusMax = Math.max(...display.byStatus.map((r) => r.count), 1);
  const byCreditMax = Math.max(...display.byCreditState.map((r) => r.count), 1);
  const byServiceMax = Math.max(...display.byService.map((r) => r.count), 1);

  return (
    <AnalyticsCard
      accent="emerald"
      variant="container"
      className="scroll-mt-24"
    >
      <SectionHeader
        iconImage={PLATFORM_LOGOS.lsa.url}
        title="Local Service Ads"
        subtitle={
          hasApi
            ? "Charged leads, cost & calls from Google LSA"
            : "Leads & messages from Google LSA"
        }
      />

      {/* Shared controls row — drives everything below */}
      {hasApi && (
        <Subsection
          label="Date range"
          hint={kpiData?.configured ? kpiData.windowLabel : `${startDate} → ${endDate}`}
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-2.5">
              {!showSingleAccount && (
                <div className="flex flex-col gap-1">
                  <Label className="text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-medium">
                    Account
                  </Label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    disabled={pending}
                    className="h-8 rounded-md border border-border/60 bg-background px-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="all">All accounts ({customerIds.length})</option>
                    {customerIds.map((id) => (
                      <option key={id} value={id}>
                        #{id}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex flex-col gap-1">
                <Label className="text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-medium">
                  From
                </Label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  disabled={pending}
                  className="h-8 w-[140px] text-[13px]"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label className="text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground font-medium">
                  To
                </Label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  disabled={pending}
                  className="h-8 w-[140px] text-[13px]"
                />
              </div>
              <Button
                size="sm"
                onClick={() => load()}
                disabled={pending}
                className="h-8"
              >
                Filter
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => load({ bypassCache: true })}
                disabled={pending}
                className="h-8 w-8 p-0"
                title="Refresh (bypass cache)"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`}
                />
              </Button>
            </div>

            {showReviews && kpis && (
              <div className="flex items-center gap-2 rounded-full bg-amber-500/12 ring-1 ring-inset ring-amber-500/25 px-3 py-1">
                <Star className="h-3.5 w-3.5 fill-amber-400 stroke-amber-400" />
                <span className="text-[13px] font-semibold text-foreground tabular-nums">
                  {kpis.averageRating > 0
                    ? fmtDecimal(kpis.averageRating, 1)
                    : "—"}
                </span>
                <span className="text-[11.5px] text-muted-foreground">
                  · {fmtNum(kpis.totalReviews)} reviews
                </span>
              </div>
            )}
          </div>

          {/* Errors */}
          {kpiData?.configured && kpiData.errors.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {kpiData.errors.map((err) => (
                <div
                  key={err.customerId}
                  className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-3 py-1.5 text-[12px] text-amber-700 dark:text-amber-300"
                >
                  <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>
                    Couldn&apos;t load account{" "}
                    <span className="font-mono">#{err.customerId}</span>:{" "}
                    {err.message}
                  </span>
                </div>
              ))}
            </div>
          )}
          {loadError && (
            <div className="mt-3 flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.06] px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}
        </Subsection>
      )}

      {/* Live KPI tiles */}
      {hasApi && !notConfigured && (
        <Subsection label="Live API metrics">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <MetricTile
              label="Charged leads"
              accent="emerald"
              value={kpis ? fmtNum(kpis.chargedLeads) : "—"}
              prior={kpis ? fmtNum(kpis.prior.chargedLeads) : undefined}
              currentRaw={kpis?.chargedLeads}
              priorRaw={kpis?.prior.chargedLeads}
            />
            <MetricTile
              label="Total cost"
              accent="emerald"
              value={kpis ? fmtMoney(kpis.totalCost) : "—"}
              prior={kpis ? fmtMoney(kpis.prior.totalCost) : undefined}
              currentRaw={kpis?.totalCost}
              priorRaw={kpis?.prior.totalCost}
              positiveIsGood={false}
            />
            <MetricTile
              label="Phone calls"
              accent="emerald"
              value={kpis ? fmtNum(kpis.phoneCalls) : "—"}
              prior={kpis ? fmtNum(kpis.prior.phoneCalls) : undefined}
              currentRaw={kpis?.phoneCalls}
              priorRaw={kpis?.prior.phoneCalls}
            />
            <MetricTile
              label="Connected calls"
              accent="emerald"
              value={kpis ? fmtNum(kpis.connectedCalls) : "—"}
              prior={kpis ? fmtNum(kpis.prior.connectedCalls) : undefined}
              currentRaw={kpis?.connectedCalls}
              priorRaw={kpis?.prior.connectedCalls}
            />
            <MetricTile
              label="Missed calls"
              accent="rose"
              value={kpis ? fmtNum(kpis.missedCalls) : "—"}
              prior={kpis ? fmtNum(kpis.prior.missedCalls) : undefined}
              currentRaw={kpis?.missedCalls}
              priorRaw={kpis?.prior.missedCalls}
              positiveIsGood={false}
            />
            <MetricTile
              label="Cost / lead"
              accent="emerald"
              value={
                kpis && kpis.chargedLeads > 0
                  ? fmtMoney(kpis.costPerLead)
                  : "—"
              }
              prior={
                kpis && kpis.prior.chargedLeads > 0
                  ? fmtMoney(kpis.prior.costPerLead)
                  : undefined
              }
              currentRaw={kpis?.chargedLeads ? kpis.costPerLead : undefined}
              priorRaw={
                kpis?.prior.chargedLeads ? kpis.prior.costPerLead : undefined
              }
              positiveIsGood={false}
            />
          </div>
        </Subsection>
      )}

      {notConfigured && (
        <Subsection label="Live API metrics">
          <div
            className={`${SUBCARD_CHROME} p-4 text-[12.5px] text-muted-foreground`}
          >
            <p className="font-medium text-foreground/80 mb-1">
              LSA API not configured
            </p>
            <p>
              Set <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_ID</code>,{" "}
              <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_SECRET</code>,{" "}
              <code className="font-mono text-[11px]">GOOGLE_ADS_REFRESH_TOKEN</code>, and{" "}
              <code className="font-mono text-[11px]">GOOGLE_LSA_MANAGER_CUSTOMER_ID</code>{" "}
              to enable live LSA metrics.
            </p>
          </div>
        </Subsection>
      )}

      {/* Daily leads (magnet DB) */}
      {display.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily leads"
          hint={
            <>
              Total:{" "}
              <span className="font-semibold text-foreground/80 tabular-nums">
                {fmtNum(display.summary.total)}
              </span>
            </>
          }
        >
          <AreaSparkline
            buckets={display.daily.map((d) => ({
              date: d.date,
              value: d.count,
            }))}
            comparison={subData ? undefined : data.dailyPrior}
            accent="text-emerald-500"
            label="lsa-daily"
          />
        </Subsection>
      )}

      {/* Breakdowns (magnet DB) */}
      <Subsection label="Breakdowns">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 items-start">
          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By lead type
            </p>
            <div className="space-y-2">
              {display.byType.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                display.byType.map((r) => (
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

          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By status
            </p>
            <div className="space-y-2">
              {display.byStatus.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                display.byStatus.map((r) => (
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

          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Credit decision
            </p>
            <div className="space-y-2">
              {display.byCreditState.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                display.byCreditState.map((r) => (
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

          <div className={`flex flex-col gap-3 ${SUBCARD_CHROME} p-3.5`}>
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top services
            </p>
            <div className="space-y-2">
              {display.byService.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                display.byService.map((r) => (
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
          rows={display.recentMessages}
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
