"use client";

import { useEffect, useState, useTransition } from "react";
import { RefreshCw, AlertCircle, Star } from "lucide-react";
import { getLsaKpis, type LsaKpisResult } from "@/actions/lsa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MetricTile,
  Subsection,
  SUBCARD_CHROME,
  fmtMoney,
  fmtNum,
  fmtDecimal,
} from "../primitives";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
/** First day of the current month in ISO (YYYY-MM-DD). */
function firstOfMonthIso(): string {
  const d = new Date();
  d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}

/**
 * Renders the live Google LSA KPI panel at the top of LsaSection.
 * The parent gates rendering by `customerIds.length > 0`; this component
 * assumes at least one customer ID is present.
 */
export function LsaKpiPanel({ customerIds }: { customerIds: string[] }) {
  const [startDate, setStartDate] = useState<string>(() => firstOfMonthIso());
  const [endDate, setEndDate] = useState<string>(() => todayIso());
  const [mode, setMode] = useState<string>("all");
  const [data, setData] = useState<LsaKpisResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = (opts?: { bypassCache?: boolean }) => {
    setLoadError(null);
    startTransition(async () => {
      try {
        const result = await getLsaKpis({
          customerIds,
          startDate,
          endDate,
          mode,
          bypassCache: opts?.bypassCache,
        });
        setData(result);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Failed to load LSA data");
      }
    });
  };

  // Initial load + re-load when mode changes (date changes require Filter click).
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (data && !data.configured) {
    return (
      <Subsection label="Live API metrics">
        <div className={`${SUBCARD_CHROME} p-4 text-[12.5px] text-muted-foreground`}>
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
    );
  }

  const kpis = data?.configured ? data.kpis : null;
  const showSingleAccount = customerIds.length === 1;

  const showReviews = !!(kpis && (kpis.totalReviews > 0 || kpis.averageRating > 0));

  return (
    <Subsection
      label="Live API metrics"
      hint={data?.configured ? data.windowLabel : "Charged leads, cost, calls"}
    >
      {/* Controls + reviews badge — single horizontal row, balanced */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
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

        {/* Reviews + rating chip — lifetime metrics, separated from date-bound KPIs */}
        {showReviews && kpis && (
          <div className="flex items-center gap-2 rounded-full bg-amber-500/12 ring-1 ring-inset ring-amber-500/25 px-3 py-1">
            <Star className="h-3.5 w-3.5 fill-amber-400 stroke-amber-400" />
            <span className="text-[13px] font-semibold text-foreground tabular-nums">
              {kpis.averageRating > 0 ? fmtDecimal(kpis.averageRating, 1) : "—"}
            </span>
            <span className="text-[11.5px] text-muted-foreground">
              · {fmtNum(kpis.totalReviews)} reviews
            </span>
          </div>
        )}
      </div>

      {/* Per-account error banners */}
      {data?.configured && data.errors.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {data.errors.map((err) => (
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

      {/* Top-level load error */}
      {loadError && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.06] px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* KPI grid */}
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
            kpis && kpis.chargedLeads > 0 ? fmtMoney(kpis.costPerLead) : "—"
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
  );
}
