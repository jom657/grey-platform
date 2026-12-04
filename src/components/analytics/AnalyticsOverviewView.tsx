"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { AnalyticsWindowToggle } from "./AnalyticsWindowToggle";
import { AnalyticsKpiGrid, LeadsDailyCard } from "./AnalyticsKpiGrid";
import { ConversionFunnel, deriveFunnel } from "./ConversionFunnel";
import { RankCompareCard } from "./RankCompareCard";
import { BySourceGrid } from "./BySourceGrid";
import { AiInsightBanner } from "./AiInsightBanner";
import { PerformanceScoresCard } from "./PerformanceScoresCard";
import { HeadlineReadCard } from "./HeadlineReadCard";
import { KeyFindingsCard } from "./KeyFindingsCard";
import { HealthCountTrio } from "./HealthCountTrio";
import { TopMoversTable } from "./TopMoversTable";
import { Layers, RefreshCw, Users } from "lucide-react";
import { SourceTabsBar } from "./SourceTabsBar";
import { SourceHeader } from "./SourceHeader";
import { SOURCE_BY_ID, parseSourceId, type SourceId } from "./source-registry";
import { FacebookAdsView } from "./source-views/FacebookAdsView";
import { GoogleAdsView } from "./source-views/GoogleAdsView";
import { LsaView } from "./source-views/LsaView";
import { GbpView } from "./source-views/GbpView";
import { GhlView } from "./source-views/GhlView";
import { SiteHealthView } from "./source-views/SiteHealthView";
import { LlmVisibilityView } from "./source-views/LlmVisibilityView";
import { RankTrackerView } from "./source-views/RankTrackerView";
import { BacklinksView } from "./source-views/BacklinksView";
import { GscView } from "./source-views/GscView";
import { BingView } from "./source-views/BingView";
import { GaView } from "./source-views/GaView";
import { LlmView } from "./source-views/LlmView";
import { LocalPresenceView } from "./source-views/LocalPresenceView";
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
import type { AnalyticsWindow, CustomRange } from "@/lib/analytics/types";

/** Sources the agency portal never shows: live or paid-on-demand panels, HighLevel, team-only presence. */
const AGENCY_HIDDEN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "bing",
  "ghl",
  "local",
  "siteHealth",
  "llmVisibility",
  "rankTracker",
  "backlinks",
]);

/** Stable cache key combining window + custom range + clientId so the effect re-runs when any change. */
function cacheKey(
  window: AnalyticsWindow,
  custom: CustomRange | undefined,
  clientId: string | null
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
  lockedClientIds = null,
  viewer = "team",
}: {
  /** "agency" is the agency portal: no Bing, live LSA panel, HighLevel, "Open in" links,
   *  on-demand paid panels or team-only widgets and links. */
  viewer?: "team" | "agency";
  initial: AnalyticsOverview;
  initialClientId?: string | null;
  clientOptions?: ClientFilterOption[];
  /** When set (CLIENT users), the filter is locked: only these IDs are
   *  selectable, the "Show all clients" option is hidden, and clientId
   *  always resolves to one of them. */
  lockedClientIds?: string[] | null;
}) {
  const isLocked = lockedClientIds != null && lockedClientIds.length > 0;
  const isAgency = viewer === "agency";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [data, setData] = useState<AnalyticsOverview>(initial);
  const [customRange, setCustomRange] = useState<CustomRange | undefined>(undefined);
  const [clientId, setClientId] = useState<string | null>(initialClientId);
  const [activeSource, setActiveSource] = useState<SourceId>(() => {
    const parsed = parseSourceId(searchParams.get("source"));
    return isAgency && AGENCY_HIDDEN_SOURCES.has(parsed) ? "overview" : parsed;
  });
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
    forClientId: string | null;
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
    if (filteringByClient || isAgency) {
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
  }, [data.window, customRange, dataKey, filteringByClient, isAgency]);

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
    if (filteringByClient || isAgency) {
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
  }, [data.window, customRange, dataKey, filteringByClient, isAgency]);

  const syncUrl = (
    next: { clientId?: string | null; source?: SourceId } = {}
  ) => {
    const params = new URLSearchParams(searchParams.toString());
    if ("clientId" in next) {
      if (next.clientId == null) params.delete("clientId");
      else params.set("clientId", String(next.clientId));
    }
    if ("source" in next && next.source) {
      if (next.source === "overview") params.delete("source");
      else params.set("source", next.source);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const handleSourceChange = (next: SourceId) => {
    if (next === activeSource) return;
    setActiveSource(next);
    syncUrl({ source: next });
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

  const handleClientChange = (nextId: string | null) => {
    if (nextId === clientId) return;
    // Locked view (CLIENT users): never allow "show all" — collapse to
    // the first allowed ID if the chip's clear path is somehow hit.
    if (isLocked && nextId == null) {
      nextId = lockedClientIds?.[0] ?? clientId;
      if (nextId === clientId) return;
    }
    if (isLocked && nextId != null && !lockedClientIds?.includes(nextId)) {
      return; // ignore — out of scope
    }
    startTransition(async () => {
      const fresh = await getAnalyticsOverview(data.window, customRange, nextId);
      setClientId(nextId);
      setData(fresh);
      syncUrl({ clientId: nextId });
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

  const sourceMeta = SOURCE_BY_ID[activeSource];
  const detailedPayload = detailedResult?.detailed ?? null;
  const scopeLabel = currentClient
    ? currentClient.businessName
    : detailedPayload?.scopeLabel ?? "All clients";
  const localPresenceForView =
    filteringByClient && localPresence.forClientId === clientId
      ? localPresence.result
      : null;

  return (
    <div className="analytics-stage space-y-6 sm:space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1.5 min-w-0">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            <span
              className="dot-pulse"
              style={{ background: "var(--pos, #36d399)", color: "var(--pos, #36d399)" }}
              aria-hidden
            />
            <span className="text-primary">Live</span>
            <span aria-hidden>·</span>
            <span>Marketing analytics</span>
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
              /* Locked → no "Show all clients" affordance; users can
                 only flip between the IDs they're scoped to. With a
                 single allowed client the chip stays informational. */
              locked={isLocked}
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

      {!data.configured && isAgency && (
        <p className="rounded-2xl border border-border/60 bg-card px-5 py-6 text-center text-sm text-muted-foreground">
          Analytics is unavailable right now. Please try again in a few minutes.
        </p>
      )}

      {!data.configured && !isAgency && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
          Analytics is not configured. Set{" "}
          <code className="px-1 py-0.5 rounded bg-amber-500/15 text-[11.5px]">ANALYTICS_READER_URL</code> and{" "}
          <code className="px-1 py-0.5 rounded bg-amber-500/15 text-[11.5px]">ANALYTICS_TENANT_URL</code>{" "}
          in the environment to enable it.
        </div>
      )}

      {data.agencyEmpty && (
        <div className="rounded-2xl border border-border/60 bg-card px-4 py-10 text-center">
          <p className="text-[14px] font-semibold">{isAgency ? "No analytics yet" : "No analytics for this agency yet"}</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            {isAgency ? "Add a client to see its analytics here." : "None of its clients have analytics turned on."}
          </p>
        </div>
      )}

      {data.configured && !data.agencyEmpty && (
        <SourceTabsBar
          active={activeSource}
          onChange={handleSourceChange}
          /* Local Presence is per-client data (geogrid links + AdviceLocal
             dashboard). Hide the tab on the all-clients view; reveal it once
             a client is selected and we know the data exists. */
          hiddenIds={(() => {
            const hidden = new Set<SourceId>(isAgency ? AGENCY_HIDDEN_SOURCES : []);
            // Site Health (PageSpeed) + AI Visibility (LLM queries) are
            // single-client only.
            if (!filteringByClient) {
              hidden.add("siteHealth");
              hidden.add("llmVisibility");
              hidden.add("rankTracker");
              hidden.add("backlinks");
            }
            // Local Presence: single-client AND the client actually has data.
            const localOk =
              filteringByClient &&
              localPresenceForView &&
              (localPresenceForView.geogridLinks.length > 0 ||
                !!localPresenceForView.adviceLocalLink);
            if (!localOk) hidden.add("local");
            return hidden;
          })()}
          /* Single-client view: hide tabs for unconnected platforms so the
             user doesn't waste a click on something they don't have. */
          links={filteringByClient ? localPresenceForView?.links ?? null : null}
        />
      )}

      {/* ────────────── Overview body ────────────── */}
      {data.configured && !data.agencyEmpty && activeSource === "overview" && (
        <div className="fade-up space-y-6 sm:space-y-8">
          {!filteringByClient && !isAgency && overallResult?.analysis && (
            <AiInsightBanner analysis={overallResult.analysis} />
          )}
          {!filteringByClient && !isAgency && data.unlinkedClientCount > 0 && (
            <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-3 text-[12.5px] text-muted-foreground">
              <span className="font-medium text-foreground">
                {data.unlinkedClientCount}
              </span>{" "}
              analytics client{data.unlinkedClientCount === 1 ? "" : "s"} not yet
              linked to a project. Open the matching project &rarr; Settings to link
              it manually.
            </div>
          )}

          <AnalyticsKpiGrid kpis={data.kpis} detailed={detailedPayload} />

          {/* Leads daily + Conversion funnel (1.6fr / 1fr on desktop) */}
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <LeadsDailyCard kpis={data.kpis} windowLabel={data.windowLabel} />
            <ConversionFunnel
              stages={deriveFunnel(data.kpis, detailedPayload)}
              windowLabel={data.windowLabel}
            />
          </div>

          {/* Keyword rankings — single-client only; portfolio has no shared
              keyword set. rankCompare is null in portfolio view. */}
          {filteringByClient && detailedPayload?.gsc.rankCompare && (
            <RankCompareCard
              rows={detailedPayload.gsc.rankCompare}
              windowLabel={data.windowLabel}
            />
          )}

          {/* By Source — 3×3 tile grid */}
          <section className="space-y-4">
            <div className="flex items-center gap-3">
              <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
                <Layers className="h-3 w-3" />
                By source
              </p>
              <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
              <span className="text-[11px] text-muted-foreground">
                {detailedLoading ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Loading channels…
                  </span>
                ) : (
                  "Jump to a channel for deep metrics"
                )}
              </span>
            </div>
            <BySourceGrid
              detailed={detailedPayload}
              links={filteringByClient ? localPresenceForView?.links ?? null : null}
              loading={detailedLoading}
              hideSources={isAgency ? AGENCY_HIDDEN_SOURCES : undefined}
              onJumpTo={handleSourceChange}
            />
          </section>

          {!filteringByClient && !isAgency && (
            <section id="overall-analysis" className="space-y-4 scroll-mt-6">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[9px]"
                    style={{
                      background: "var(--accent-soft, rgba(100,116,139,0.12))",
                      color: "var(--accent, #64748B)",
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <h3
                      className="text-[15px] font-semibold tracking-tight"
                      style={{ color: "var(--text-0, currentColor)" }}
                    >
                      Overall analysis
                    </h3>
                    <p
                      className="text-[11.5px] mt-0.5"
                      style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
                    >
                      SEO-weighted period-over-period
                      {overallResult
                        ? ` · ${overallResult.analysis.clientsEvaluated} active client${overallResult.analysis.clientsEvaluated === 1 ? "" : "s"}`
                        : ""}
                    </p>
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {(overallLoading || healthLoading) && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                  )}
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-7 text-[11.5px] font-medium border whitespace-nowrap"
                    style={{
                      background: "var(--accent-soft, rgba(100,116,139,0.12))",
                      borderColor: "var(--accent-line, rgba(100,116,139,0.28))",
                      color: "var(--accent, #64748B)",
                    }}
                  >
                    <span
                      className="dot-pulse"
                      style={{ background: "var(--accent, #64748B)", color: "var(--accent, #64748B)" }}
                      aria-hidden
                    />
                    Auto-refresh
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleWindowChange(data.window, customRange)
                    }
                    disabled={pending}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 h-7 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-card/40 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Re-run
                  </button>
                </div>
              </div>

              {/* Headline read (1.4fr) + Performance scores (1fr) */}
              <div className="grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                {overallResult ? (
                  <HeadlineReadCard analysis={overallResult.analysis} />
                ) : (
                  <div className="rounded-[12px] border border-border/40 bg-muted/10 px-4 py-12 text-center text-[12.5px] text-muted-foreground">
                    {overallLoading ? "Scoring clients…" : "Couldn't load the analysis."}
                  </div>
                )}
                {healthResult ? (
                  <PerformanceScoresCard health={healthResult.health} />
                ) : (
                  <div className="rounded-[12px] border border-border/40 bg-muted/10 px-4 py-12 text-center text-[12.5px] text-muted-foreground">
                    {healthLoading ? "Scoring the book…" : "—"}
                  </div>
                )}
              </div>

              {/* Key findings 4-col strip */}
              {overallResult && (
                <KeyFindingsCard bullets={overallResult.analysis.bullets} />
              )}
            </section>
          )}

          {!filteringByClient && !isAgency && (
            <section id="client-health" className="space-y-4 scroll-mt-6">
              <div className="flex items-center gap-3">
                <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
                  <Users className="h-3 w-3" />
                  Client health
                </p>
                <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
                {healthLoading && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                )}
              </div>
              {healthResult ? (
                <>
                  <HealthCountTrio distribution={healthResult.health.distribution} />
                  <TopMoversTable health={healthResult.health} clients={data.clients} />
                </>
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
        </div>
      )}

      {/* ────────────── Single source body ────────────── */}
      {data.configured && !data.agencyEmpty && activeSource !== "overview" && (
        <div className="source-view fade-up space-y-5">
          {detailedPayload ? (
            <SourceSectionRenderer
              sourceId={activeSource}
              detailed={detailedPayload}
              localPresence={localPresenceForView}
              clientId={clientId}
              meta={sourceMeta}
              scopeLabel={scopeLabel}
              agency={isAgency}
            />
          ) : detailedLoading ? (
            <>
              <SourceHeader meta={sourceMeta} scopeLabel={scopeLabel} />
              <p className="text-[12px] text-muted-foreground py-12 text-center">
                Loading {sourceMeta.label}&hellip;
              </p>
            </>
          ) : (
            <>
              <SourceHeader meta={sourceMeta} scopeLabel={scopeLabel} />
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300 font-mono">
                {detailedError ?? "Couldn't load this source."}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Dispatches to the right per-source view. Each view owns its own
 *  SourceHeader so it can customize subtitle + CTA (e.g. Facebook Ads has
 *  a dynamic "No active spend · N paused" subtitle and a "Resume campaign"
 *  primary button). The view receives `meta` + `scopeLabel` and composes
 *  `<SourceHeader meta={…} scopeLabel={…} subtitle={…} right={…} />`. */
function SourceSectionRenderer({
  sourceId,
  detailed,
  localPresence,
  clientId,
  meta: metaIn,
  scopeLabel,
  agency = false,
}: {
  sourceId: SourceId;
  detailed: NonNullable<DetailedAnalyticsResult>["detailed"];
  localPresence: LocalPresence | null;
  clientId: string | null;
  meta: import("./source-registry").SourceMeta;
  scopeLabel?: string;
  agency?: boolean;
}) {
  // Agency portal: no "Open in" links and no live LSA panel (an empty id list hides it).
  const meta = agency ? { ...metaIn, openInUrl: undefined } : metaIn;
  if (agency) detailed = { ...detailed, lsa: { ...detailed.lsa, customerIds: [] } };
  switch (sourceId) {
    case "fb":
      return <FacebookAdsView data={detailed.fbAds} meta={meta} scopeLabel={scopeLabel} />;
    case "google":
      return <GoogleAdsView data={detailed.googleAds} meta={meta} scopeLabel={scopeLabel} />;
    case "lsa":
      return <LsaView data={detailed.lsa} meta={meta} scopeLabel={scopeLabel} />;
    case "gbp":
      return <GbpView data={detailed.gbp} meta={meta} scopeLabel={scopeLabel} />;
    case "local":
      return (
        <LocalPresenceView
          data={localPresence}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    case "siteHealth":
      return (
        <SiteHealthView
          clientId={clientId}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    case "llmVisibility":
      return (
        <LlmVisibilityView
          clientId={clientId}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    case "rankTracker":
      return (
        <RankTrackerView
          clientId={clientId}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    case "backlinks":
      return (
        <BacklinksView
          clientId={clientId}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    case "gsc":
      return <GscView data={detailed.gsc} meta={meta} scopeLabel={scopeLabel} />;
    case "bing":
      return <BingView data={detailed.bing} meta={meta} scopeLabel={scopeLabel} />;
    case "ga":
      return <GaView data={detailed.ga} meta={meta} scopeLabel={scopeLabel} />;
    case "llm":
      return <LlmView data={detailed.llm} meta={meta} scopeLabel={scopeLabel} />;
    case "ghl":
      return (
        <GhlView
          forms={detailed.ghlForms}
          calls={detailed.ghlCalls}
          opportunities={detailed.ghlOpportunities}
          meta={meta}
          scopeLabel={scopeLabel}
        />
      );
    default:
      return null;
  }
}
