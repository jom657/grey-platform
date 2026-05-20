"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { AnalyticsWindowToggle } from "./AnalyticsWindowToggle";
import { AnalyticsKpiGrid } from "./AnalyticsKpiGrid";
import { DetailedAnalyticsSections } from "./DetailedSections";
import { OverallAnalysisSection } from "./OverallAnalysisSection";
import { ClientHealthSection } from "./ClientHealthSection";
import {
  ClientFilterChip,
  type ClientFilterOption,
} from "./ClientFilterChip";
import {
  getAnalyticsOverview,
  getClientHealth,
  getClientLocalPresence,
  getDetailedOverview,
  getOverallAnalysis,
  type AnalyticsOverview,
  type ClientHealthResult,
  type DetailedAnalyticsResult,
  type LocalPresence,
  type OverallAnalysisResult,
} from "@/actions/analytics";
import type { AnalyticsWindow, CustomRange } from "@/lib/magnet/types";

/** Stable cache key combining window + custom range + clientId so the effect re-runs when any change. */
function cacheKey(
  window: AnalyticsWindow,
  custom: CustomRange | undefined,
  clientId: number | null
): string {
  const base =
    window === "custom" && custom
      ? `custom:${custom.start}:${custom.end}`
      : window;
  return `${base}|${clientId ?? "all"}`;
}

export function AnalyticsOverviewView({
  initial,
  initialClientId = null,
  clientOptions = [],
}: {
  initial: AnalyticsOverview;
  initialClientId?: number | null;
  clientOptions?: ClientFilterOption[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [data, setData] = useState<AnalyticsOverview>(initial);
  const [customRange, setCustomRange] = useState<CustomRange | undefined>(undefined);
  const [clientId, setClientId] = useState<number | null>(initialClientId);
  const [detailed, setDetailed] = useState<{
    result: DetailedAnalyticsResult | null;
    forKey: string | null;
    error: string | null;
  }>({ result: null, forKey: null, error: null });
  const [overall, setOverall] = useState<{
    result: OverallAnalysisResult | null;
    forKey: string | null;
    error: string | null;
  }>({ result: null, forKey: null, error: null });
  const [health, setHealth] = useState<{
    result: ClientHealthResult | null;
    forKey: string | null;
    error: string | null;
  }>({ result: null, forKey: null, error: null });
  // Local presence (geogrid + AdviceLocal) — only fetched when a single client
  // is selected. Keyed by clientId so we don't refetch on window changes
  // (links don't change with date range).
  const [localPresence, setLocalPresence] = useState<{
    result: LocalPresence | null;
    forClientId: number | null;
  }>({ result: null, forClientId: null });
  const [pending, startTransition] = useTransition();

  const dataKey = cacheKey(data.window, customRange, clientId);
  const filteringByClient = clientId != null;
  const currentClient = filteringByClient
    ? clientOptions.find((o) => o.id === clientId) ?? null
    : null;

  useEffect(() => {
    let cancelled = false;
    getDetailedOverview(data.window, customRange, clientId)
      .then((d) => {
        if (!cancelled)
          setDetailed({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[analytics] getDetailedOverview failed:", err);
        if (!cancelled)
          setDetailed({ result: null, forKey: dataKey, error: msg });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, clientId, dataKey]);

  useEffect(() => {
    // Overall Analysis is a cross-client narrative — skip it when filtering to a single client.
    if (filteringByClient) {
      setOverall({ result: null, forKey: dataKey, error: null });
      return;
    }
    let cancelled = false;
    getOverallAnalysis(data.window, customRange)
      .then((d) => {
        if (!cancelled) setOverall({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[analytics] getOverallAnalysis failed:", err);
        if (!cancelled) setOverall({ result: null, forKey: dataKey, error: msg });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, dataKey, filteringByClient]);

  const detailedLoading = detailed.forKey !== dataKey;
  const detailedResult = detailed.forKey === dataKey ? detailed.result : null;
  const detailedError = detailed.forKey === dataKey ? detailed.error : null;

  const overallLoading = overall.forKey !== dataKey;
  const overallResult = overall.forKey === dataKey ? overall.result : null;

  const healthLoading = health.forKey !== dataKey;
  const healthResult = health.forKey === dataKey ? health.result : null;

  useEffect(() => {
    // Local presence is per-client — drop it on the cross-client view.
    if (!filteringByClient || clientId == null) {
      setLocalPresence({ result: null, forClientId: null });
      return;
    }
    // Cached for this clientId? Nothing to do — the iframe URL is stable.
    if (localPresence.forClientId === clientId) return;
    let cancelled = false;
    getClientLocalPresence(clientId)
      .then((d) => {
        if (!cancelled) setLocalPresence({ result: d, forClientId: clientId });
      })
      .catch((err: unknown) => {
        console.error("[analytics] getClientLocalPresence failed:", err);
        if (!cancelled)
          setLocalPresence({ result: null, forClientId: clientId });
      });
    return () => {
      cancelled = true;
    };
  }, [filteringByClient, clientId, localPresence.forClientId]);

  useEffect(() => {
    // Client Health ranks the whole book — skip when filtering to one client.
    if (filteringByClient) {
      setHealth({ result: null, forKey: dataKey, error: null });
      return;
    }
    let cancelled = false;
    getClientHealth(data.window, customRange)
      .then((d) => {
        if (!cancelled) setHealth({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[analytics] getClientHealth failed:", err);
        if (!cancelled) setHealth({ result: null, forKey: dataKey, error: msg });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, dataKey, filteringByClient]);

  const syncUrl = (nextClientId: number | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextClientId == null) params.delete("clientId");
    else params.set("clientId", String(nextClientId));
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const handleWindowChange = (next: AnalyticsWindow, nextRange?: CustomRange) => {
    if (next !== "custom" && next === data.window && !customRange) return;
    if (
      next === "custom" &&
      data.window === "custom" &&
      customRange &&
      nextRange &&
      customRange.start === nextRange.start &&
      customRange.end === nextRange.end
    )
      return;

    startTransition(async () => {
      const effectiveRange = next === "custom" ? nextRange : undefined;
      const fresh = await getAnalyticsOverview(next, effectiveRange, clientId);
      setCustomRange(effectiveRange);
      setData(fresh);
    });
  };

  const handleClientChange = (nextId: number | null) => {
    if (nextId === clientId) return;
    startTransition(async () => {
      const fresh = await getAnalyticsOverview(data.window, customRange, nextId);
      setClientId(nextId);
      setData(fresh);
      syncUrl(nextId);
    });
  };

  const subtitle = currentClient ? (
    <>
      Performance for{" "}
      <span className="font-medium text-foreground/80">
        {currentClient.businessName}
      </span>{" "}
      &middot;{" "}
      <span className="font-medium text-foreground/80">
        {data.windowLabel.toLowerCase()}
      </span>
      .
    </>
  ) : (
    <>
      Cross-client paid spend, leads, calls, and organic surface for{" "}
      <span className="font-medium text-foreground/80">
        {data.windowLabel.toLowerCase()}
      </span>
      .
    </>
  );

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1.5 min-w-0">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>Analytics</span>
          </p>
          <h1 className="text-[28px] sm:text-[32px] lg:text-[34px] font-bold tracking-tight leading-tight">
            Marketing <span className="text-brand-gradient">performance</span>
          </h1>
          <p className="text-sm text-muted-foreground max-w-prose">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {clientOptions.length > 0 && (
            <ClientFilterChip
              value={clientId}
              options={clientOptions}
              onChange={handleClientChange}
              disabled={pending}
            />
          )}
          <AnalyticsWindowToggle
            value={data.window}
            customRange={customRange}
            onChange={handleWindowChange}
            disabled={pending}
          />
        </div>
      </div>

      {!data.configured && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
          Analytics is not configured. Set{" "}
          <code className="px-1 py-0.5 rounded bg-amber-500/15 text-[11.5px]">MAGNET_DATABASE_URL</code>{" "}
          in the environment to enable it.
        </div>
      )}

      {data.configured && !filteringByClient && data.unlinkedClientCount > 0 && (
        <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-3 text-[12.5px] text-muted-foreground">
          <span className="font-medium text-foreground">{data.unlinkedClientCount}</span>{" "}
          analytics client{data.unlinkedClientCount === 1 ? "" : "s"} not yet linked to a project.
          Open the matching project &rarr; Settings to link it manually.
        </div>
      )}

      <AnalyticsKpiGrid kpis={data.kpis} windowLabel={data.windowLabel} />

      {data.configured && !filteringByClient && (
        <section className="space-y-4">
          <div className="flex items-center gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
              <Sparkles className="h-3 w-3" />
              Overall analysis
            </p>
            <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            {overallLoading && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
          {overallResult ? (
            <OverallAnalysisSection
              analysis={overallResult.analysis}
              windowLabel={overallResult.windowLabel}
            />
          ) : overallLoading ? (
            <p className="text-[12px] text-muted-foreground py-6 text-center">
              Scoring clients&hellip;
            </p>
          ) : (
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
              Couldn&rsquo;t load the analysis.
            </div>
          )}
        </section>
      )}

      {data.configured && !filteringByClient && (
        <section className="space-y-4">
          <div className="flex items-center gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
              <Sparkles className="h-3 w-3" />
              Client health
            </p>
            <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            {healthLoading && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
          {healthResult ? (
            <ClientHealthSection
              health={healthResult.health}
              windowLabel={healthResult.windowLabel}
            />
          ) : healthLoading ? (
            <p className="text-[12px] text-muted-foreground py-6 text-center">
              Scoring the book&hellip;
            </p>
          ) : (
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
              Couldn&rsquo;t load the health scores.
            </div>
          )}
        </section>
      )}

      {data.configured && (
        <section className="pt-2 space-y-4">
          <div className="flex items-center gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
              <Sparkles className="h-3 w-3" />
              Detailed report
            </p>
            <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            {detailedLoading && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
          {detailedResult ? (
            <DetailedAnalyticsSections
              detailed={detailedResult.detailed}
              windowLabel={detailedResult.windowLabel}
              idPrefix="ov-"
              localPresence={
                filteringByClient && localPresence.forClientId === clientId
                  ? localPresence.result
                  : null
              }
            />
          ) : detailedLoading ? (
            <p className="text-[12px] text-muted-foreground py-6 text-center">
              Crunching every platform&hellip;
            </p>
          ) : (
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300 font-mono">
              {detailedError ?? "Couldn't load the detailed report."}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
