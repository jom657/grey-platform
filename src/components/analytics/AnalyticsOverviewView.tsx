"use client";

// The analytics page (team /analytics and the portal's /portal/analytics), in the agencyseo.ai
// look: one grey panel holding a dark band (title, client picker, period), then, for one client,
// the source tabs, then the body. Without a client the page is the all-clients Overview, with the
// portfolio analysis and client health below it (agencies get their own clients').

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { AnalyticsWindowToggle } from "./AnalyticsWindowToggle";
import { AnalyticsBand, initialsOf } from "./AnalyticsBand";
import { AiInsightBanner } from "./AiInsightBanner";
import { PerformanceScoresCard } from "./PerformanceScoresCard";
import { HeadlineReadCard } from "./HeadlineReadCard";
import { KeyFindingsCard } from "./KeyFindingsCard";
import { HealthCountTrio } from "./HealthCountTrio";
import { TopMoversTable } from "./TopMoversTable";
import { SourceTabsBar } from "./SourceTabsBar";
import { SourceHeader } from "./SourceHeader";
import { SOURCE_BY_ID, parseSourceId, type SourceId } from "./source-registry";
import { AGENCY_HIDDEN_SOURCES } from "./agency-sources";
import { resolveSource, showTabs } from "./overview-routing";
import { OverviewAllClients } from "./overview/OverviewAllClients";
import { OverviewOneClient } from "./overview/OverviewOneClient";
import { useHighlights } from "./overview/use-highlights";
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
import { ClientFilterChip, type ClientFilterOption } from "./ClientFilterChip";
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

/** Stable cache key combining window + custom range + clientId so the effects re-run when any change. */
function cacheKey(window: AnalyticsWindow, custom: CustomRange | undefined, clientId: string | null): string {
  const base = window === "custom" && custom ? `custom:${custom.start}:${custom.end}` : window;
  return `${base}|${clientId ?? "all"}`;
}

function hostOf(website: string | null | undefined): string {
  if (!website) return "";
  try {
    return new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

type Loaded<T> = { result: T | null; forKey: string | null; error: string | null };

export function AnalyticsOverviewView({
  initial,
  initialClientId = null,
  clientOptions = [],
  lockedClientIds = null,
  viewer = "team",
}: {
  /** "agency" is the agency portal: everything about its own clients, except the live LSA panel
   *  (team only) and links into team projects. */
  viewer?: "team" | "agency";
  initial: AnalyticsOverview;
  initialClientId?: string | null;
  clientOptions?: ClientFilterOption[];
  /** When set (CLIENT users), the filter is locked: only these IDs are selectable, "All clients"
   *  is hidden, and clientId always resolves to one of them. */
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
  // Before vs after and Keyword rankings: read once per client, kept across tab switches.
  const highlights = useHighlights(clientId);
  const [activeSource, setActiveSource] = useState<SourceId>(() =>
    resolveSource(parseSourceId(searchParams.get("source")), { clientId: initialClientId, agency: isAgency })
  );
  const [detailed, setDetailed] = useState<Loaded<DetailedAnalyticsResult>>({ result: null, forKey: null, error: null });
  const [overall, setOverall] = useState<Loaded<OverallAnalysisResult>>({ result: null, forKey: null, error: null });
  const [health, setHealth] = useState<Loaded<ClientHealthResult>>({ result: null, forKey: null, error: null });
  // Local presence (connected platforms, geogrid, AdviceLocal): one client only, keyed by client
  // id (links don't change with the period).
  const [localPresence, setLocalPresence] = useState<{ result: LocalPresence | null; forClientId: string | null }>({
    result: null,
    forClientId: null,
  });
  const [pending, startTransition] = useTransition();
  // Bumped by Re-run to fetch the analysis and health scores again.
  const [runId, setRunId] = useState(0);

  const dataKey = cacheKey(data.window, customRange, clientId);
  const filteringByClient = clientId != null;
  const portfolio = !filteringByClient;
  const currentClient = filteringByClient ? clientOptions.find((o) => o.id === clientId) ?? null : null;

  useEffect(() => {
    let cancelled = false;
    getDetailedOverview(data.window, customRange, clientId)
      .then((d) => {
        if (!cancelled) setDetailed({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        console.error("[analytics] getDetailedOverview failed:", err);
        if (!cancelled) setDetailed({ result: null, forKey: dataKey, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, clientId, dataKey]);

  // Overall analysis and client health rank the whole book (an agency's: its own clients), all clients only.
  useEffect(() => {
    if (!portfolio) return;
    let cancelled = false;
    getOverallAnalysis(data.window, customRange)
      .then((d) => {
        if (!cancelled) setOverall({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        console.error("[analytics] getOverallAnalysis failed:", err);
        if (!cancelled) setOverall({ result: null, forKey: dataKey, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, dataKey, portfolio, runId]);

  useEffect(() => {
    if (!portfolio) return;
    let cancelled = false;
    getClientHealth(data.window, customRange)
      .then((d) => {
        if (!cancelled) setHealth({ result: d, forKey: dataKey, error: null });
      })
      .catch((err: unknown) => {
        console.error("[analytics] getClientHealth failed:", err);
        if (!cancelled) setHealth({ result: null, forKey: dataKey, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [data.window, customRange, dataKey, portfolio, runId]);

  useEffect(() => {
    if (clientId == null || localPresence.forClientId === clientId) return;
    let cancelled = false;
    getClientLocalPresence(clientId)
      .then((d) => {
        if (!cancelled) setLocalPresence({ result: d, forClientId: clientId });
      })
      .catch((err: unknown) => {
        console.error("[analytics] getClientLocalPresence failed:", err);
        if (!cancelled) setLocalPresence({ result: null, forClientId: clientId });
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, localPresence.forClientId]);

  const detailedLoading = detailed.forKey !== dataKey;
  const detailedResult = detailed.forKey === dataKey ? detailed.result : null;
  const detailedError = detailed.forKey === dataKey ? detailed.error : null;
  const overallLoading = overall.forKey !== dataKey;
  const overallResult = overall.forKey === dataKey ? overall.result : null;
  const healthLoading = health.forKey !== dataKey;
  const healthResult = health.forKey === dataKey ? health.result : null;

  const syncUrl = (next: { clientId?: string | null; source?: SourceId } = {}) => {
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

  const handleSourceChange = (requested: SourceId) => {
    const next = resolveSource(requested, { clientId, agency: isAgency });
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

  const rerun = () =>
    startTransition(async () => {
      const fresh = await getAnalyticsOverview(data.window, customRange, clientId);
      setData(fresh);
      setRunId((n) => n + 1);
    });

  const handleClientChange = (nextId: string | null) => {
    if (nextId === clientId) return;
    // Locked view (CLIENT users): never "all clients", never a client outside the scope.
    if (isLocked && nextId == null) {
      nextId = lockedClientIds?.[0] ?? clientId;
      if (nextId === clientId) return;
    }
    if (isLocked && nextId != null && !lockedClientIds?.includes(nextId)) return;
    startTransition(async () => {
      const fresh = await getAnalyticsOverview(data.window, customRange, nextId);
      const source = resolveSource(activeSource, { clientId: nextId, agency: isAgency });
      setClientId(nextId);
      setActiveSource(source);
      setData(fresh);
      syncUrl({ clientId: nextId, source });
    });
  };

  const sourceMeta = SOURCE_BY_ID[activeSource];
  const detailedPayload = detailedResult?.detailed ?? null;
  const scopeLabel = currentClient ? currentClient.businessName : detailedPayload?.scopeLabel ?? "All clients";
  const localPresenceForView = filteringByClient && localPresence.forClientId === clientId ? localPresence.result : null;
  const ready = data.configured && !data.agencyEmpty;

  const hiddenTabs = (() => {
    const hidden = new Set<SourceId>(isAgency ? AGENCY_HIDDEN_SOURCES : []);
    // Local Presence: only when the client has geogrid or AdviceLocal links.
    const localOk =
      localPresenceForView && (localPresenceForView.geogridLinks.length > 0 || !!localPresenceForView.adviceLocalLink);
    if (!localOk) hidden.add("local");
    return hidden;
  })();

  const bandTitle = currentClient ? currentClient.businessName : "All clients";
  const bandSubtitle = currentClient
    ? hostOf(currentClient.website)
    : clientOptions.length === 0
      ? "Compared with the previous period"
      : `All ${clientOptions.length} client${clientOptions.length === 1 ? "" : "s"}, compared with the previous period`;

  return (
    <div className="analytics-stage">
      <div className="an-panel space-y-5">
        <AnalyticsBand
          title={bandTitle}
          subtitle={bandSubtitle}
          tile={currentClient ? { kind: "initials", text: initialsOf(currentClient.businessName) } : { kind: "icon" }}
          right={
            <>
              {pending && <Loader2 className="h-4 w-4 animate-spin text-white/70" aria-label="Loading" />}
              {clientOptions.length > 0 && (
                <ClientFilterChip
                  value={clientId}
                  options={clientOptions}
                  onChange={handleClientChange}
                  disabled={pending}
                  locked={isLocked}
                  tone="band"
                />
              )}
              <AnalyticsWindowToggle
                value={data.window}
                customRange={customRange}
                onChange={handleWindowChange}
                disabled={pending}
                tone="band"
              />
            </>
          }
        />

        {!data.configured && isAgency && (
          <p className="an-card text-center text-[14px] text-muted-foreground">
            Analytics is unavailable right now. Please try again in a few minutes.
          </p>
        )}

        {!data.configured && !isAgency && (
          <p className="an-card text-[14px] text-muted-foreground">
            Analytics is not configured. Set <code className="rounded bg-[var(--an-sunk)] px-1 py-0.5 text-[13px]">ANALYTICS_READER_URL</code> and{" "}
            <code className="rounded bg-[var(--an-sunk)] px-1 py-0.5 text-[13px]">ANALYTICS_TENANT_URL</code> to turn it on.
          </p>
        )}

        {data.agencyEmpty && (
          <div className="an-card py-10 text-center">
            <p className="text-[16px] font-semibold">{isAgency ? "No analytics yet" : "No analytics for this agency yet"}</p>
            <p className="mt-1 text-[14px] text-muted-foreground">
              {isAgency ? "Add a client to see its analytics here." : "None of its clients have analytics turned on."}
            </p>
          </div>
        )}

        {ready && showTabs(clientId) && (
          <SourceTabsBar
            active={activeSource}
            onChange={handleSourceChange}
            hiddenIds={hiddenTabs}
            links={localPresenceForView?.links ?? null}
          />
        )}

        {ready && activeSource === "overview" && (
          <div className="space-y-6">
            {clientId != null ? (
              <OverviewOneClient
                highlights={highlights}
                kpis={data.kpis}
                detailed={detailedPayload}
                loading={detailedLoading}
                windowLabel={data.windowLabel}
                links={localPresenceForView?.links ?? null}
              />
            ) : (
              <OverviewAllClients
                kpis={data.kpis}
                clients={data.clients}
                detailed={detailedPayload}
                loading={detailedLoading}
                windowLabel={data.windowLabel}
                onOpenClient={(id) => handleClientChange(id)}
              />
            )}

            {portfolio && overallResult?.analysis && <AiInsightBanner analysis={overallResult.analysis} />}

            {portfolio && (
              <section id="overall-analysis" className="scroll-mt-6 space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-0">
                    <h2 className="text-[18px] font-semibold tracking-tight">Overall analysis</h2>
                    <p className="mt-0.5 text-[14px] text-muted-foreground">
                      Compared with the previous period
                      {overallResult
                        ? `, ${overallResult.analysis.clientsEvaluated} active client${overallResult.analysis.clientsEvaluated === 1 ? "" : "s"}`
                        : ""}
                    </p>
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {(overallLoading || healthLoading) && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    <button
                      type="button"
                      onClick={rerun}
                      disabled={pending}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-border bg-card px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Re-run
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                  {overallResult ? (
                    <HeadlineReadCard analysis={overallResult.analysis} />
                  ) : (
                    <div className="an-card py-12 text-center text-[14px] text-muted-foreground">
                      {overallLoading ? "Scoring clients…" : "Couldn't load the analysis."}
                    </div>
                  )}
                  {healthResult ? (
                    <PerformanceScoresCard health={healthResult.health} />
                  ) : (
                    <div className="an-card py-12 text-center text-[14px] text-muted-foreground">
                      {healthLoading ? "Scoring clients…" : "—"}
                    </div>
                  )}
                </div>
                {overallResult && <KeyFindingsCard bullets={overallResult.analysis.bullets} />}
              </section>
            )}

            {portfolio && (
              <section id="client-health" className="scroll-mt-6 space-y-4">
                <h2 className="text-[18px] font-semibold tracking-tight">Client health</h2>
                {healthResult ? (
                  <>
                    <HealthCountTrio distribution={healthResult.health.distribution} />
                    <TopMoversTable health={healthResult.health} clients={data.clients} />
                  </>
                ) : healthLoading ? (
                  <p className="py-6 text-center text-[14px] text-muted-foreground">Scoring clients…</p>
                ) : (
                  <p className="an-card text-[14px] text-muted-foreground">Couldn&rsquo;t load the health scores.</p>
                )}
              </section>
            )}
          </div>
        )}

        {ready && activeSource !== "overview" && (
          <div className="source-view space-y-5">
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
                <p className="py-12 text-center text-[14px] text-muted-foreground">Loading {sourceMeta.label}&hellip;</p>
              </>
            ) : (
              <>
                <SourceHeader meta={sourceMeta} scopeLabel={scopeLabel} />
                <p className="an-card text-[14px] text-muted-foreground">{detailedError ?? "Couldn't load this source."}</p>
              </>
            )}
          </div>
        )}
      </div>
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
  meta,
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
  // Agency portal: no live LSA panel (an empty id list hides it; getLsaKpis is team only).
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
