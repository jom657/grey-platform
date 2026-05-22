"use client";

// Live Google Local Services API panel — surfaces charged leads / cost /
// calls / cost-per-lead for the selected client's LSA accounts. Renders
// only when the magnet-DB row has at least one `lsa_customer_id` set (i.e.
// we're filtered to a single client with LSA accounts).
//
// Owns its own date-range + account-picker state, independent of the
// global analytics window — LSA's billing reports cover a longer trailing
// window than the dashboard's typical 7d / 30d.
//
// Reference: matches the per-source `SourceKpiCard` chrome from
// `source-primitives.tsx` so the live tiles align visually with the
// magnet-DB tiles directly below.

import { useEffect, useState, useTransition } from "react";
import { AlertCircle, RefreshCw, Star } from "lucide-react";
import { getLsaKpis, type LsaKpisResult } from "@/actions/lsa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ChartCard,
  SourceKpiCard,
  fmtMoney,
  fmtNum,
} from "./source-primitives";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
function firstOfMonthIso(): string {
  const d = new Date();
  d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}
function fmtDecimal(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

export function LsaKpiPanel({ customerIds }: { customerIds: string[] }) {
  const hasApi = customerIds.length > 0;
  const showSingleAccount = customerIds.length === 1;

  const [startDate, setStartDate] = useState<string>(() => firstOfMonthIso());
  const [endDate, setEndDate] = useState<string>(() => todayIso());
  const [mode, setMode] = useState<string>("all");

  const [kpiData, setKpiData] = useState<LsaKpisResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = (opts?: { bypassCache?: boolean }) => {
    if (!hasApi) return;
    setLoadError(null);
    startTransition(async () => {
      try {
        const kpis = await getLsaKpis({
          customerIds,
          startDate,
          endDate,
          mode,
          bypassCache: opts?.bypassCache,
        });
        setKpiData(kpis);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Failed to load LSA data");
      }
    });
  };

  // Re-fetch when the account picker changes; date changes wait for the
  // explicit Filter click so the user can pick start AND end without
  // two intermediate fetches.
  useEffect(() => {
    if (hasApi) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (!hasApi) return null;

  const kpis = kpiData?.configured ? kpiData.kpis : null;
  const showReviews = !!(
    kpis &&
    (kpis.totalReviews > 0 || kpis.averageRating > 0)
  );
  const notConfigured = !!(kpiData && !kpiData.configured);

  return (
    <ChartCard
      title="Live API metrics"
      subtitle={
        kpiData?.configured
          ? kpiData.windowLabel
          : `${startDate} → ${endDate}`
      }
      right={
        showReviews && kpis ? (
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3 h-7 text-[12px] font-medium"
            style={{
              background: "rgba(212, 175, 95, 0.14)",
              border: "1px solid rgba(212, 175, 95, 0.28)",
              color: "#d1b46f",
            }}
          >
            <Star
              className="h-3.5 w-3.5 fill-current stroke-current"
            />
            <span className="tabular-nums font-semibold">
              {kpis.averageRating > 0 ? fmtDecimal(kpis.averageRating, 1) : "—"}
            </span>
            <span
              className="text-[11.5px]"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              · {fmtNum(kpis.totalReviews)} reviews
            </span>
          </span>
        ) : null
      }
    >
      {/* Filter row — account picker + date inputs */}
      <div className="flex flex-wrap items-end gap-2.5 mb-4">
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
        <Button size="sm" onClick={() => load()} disabled={pending} className="h-8">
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
          <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {/* Errors */}
      {kpiData?.configured && kpiData.errors.length > 0 && (
        <div className="space-y-1.5 mb-3">
          {kpiData.errors.map((err) => (
            <div
              key={err.customerId}
              className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-3 py-1.5 text-[12px] text-amber-700 dark:text-amber-300"
            >
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>
                Couldn&apos;t load account{" "}
                <span className="font-mono">#{err.customerId}</span>: {err.message}
              </span>
            </div>
          ))}
        </div>
      )}
      {loadError && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.06] px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {notConfigured ? (
        <div
          className="rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2.5 text-[12.5px] text-amber-700 dark:text-amber-300"
        >
          <p className="font-medium mb-1">LSA API not configured</p>
          <p>
            Set{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_ID</code>,{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_SECRET</code>,{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_REFRESH_TOKEN</code>,
            and{" "}
            <code className="font-mono text-[11px]">GOOGLE_LSA_MANAGER_CUSTOMER_ID</code>{" "}
            to enable live LSA metrics.
          </p>
        </div>
      ) : (
        /* Live tiles — same chrome as the per-source KPI grid above */
        <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          <SourceKpiCard
            label="Charged leads"
            value={kpis ? fmtNum(kpis.chargedLeads) : "—"}
            context={
              kpis
                ? `vs ${fmtNum(kpis.prior.chargedLeads)} prior`
                : pending
                  ? "Loading…"
                  : "—"
            }
            current={kpis?.chargedLeads}
            prior={kpis?.prior.chargedLeads}
          />
          <SourceKpiCard
            label="Total cost"
            value={kpis ? fmtMoney(kpis.totalCost) : "—"}
            context={
              kpis ? `vs ${fmtMoney(kpis.prior.totalCost)} prior` : "—"
            }
            current={kpis?.totalCost}
            prior={kpis?.prior.totalCost}
            invertDelta
          />
          <SourceKpiCard
            label="Phone calls"
            value={kpis ? fmtNum(kpis.phoneCalls) : "—"}
            context={
              kpis ? `vs ${fmtNum(kpis.prior.phoneCalls)} prior` : "—"
            }
            current={kpis?.phoneCalls}
            prior={kpis?.prior.phoneCalls}
          />
          <SourceKpiCard
            label="Connected"
            value={kpis ? fmtNum(kpis.connectedCalls) : "—"}
            context={
              kpis ? `vs ${fmtNum(kpis.prior.connectedCalls)} prior` : "—"
            }
            current={kpis?.connectedCalls}
            prior={kpis?.prior.connectedCalls}
          />
          <SourceKpiCard
            label="Missed"
            value={kpis ? fmtNum(kpis.missedCalls) : "—"}
            context={
              kpis ? `vs ${fmtNum(kpis.prior.missedCalls)} prior` : "—"
            }
            current={kpis?.missedCalls}
            prior={kpis?.prior.missedCalls}
            invertDelta
          />
          <SourceKpiCard
            label="Cost / lead"
            value={
              kpis && kpis.chargedLeads > 0 ? fmtMoney(kpis.costPerLead) : "—"
            }
            context={
              kpis && kpis.prior.chargedLeads > 0
                ? `vs ${fmtMoney(kpis.prior.costPerLead)} prior`
                : "—"
            }
            current={kpis?.chargedLeads ? kpis.costPerLead : undefined}
            prior={
              kpis?.prior.chargedLeads ? kpis.prior.costPerLead : undefined
            }
            invertDelta
          />
        </div>
      )}
    </ChartCard>
  );
}
