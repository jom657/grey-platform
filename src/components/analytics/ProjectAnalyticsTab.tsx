"use client";

import { useEffect, useState, useTransition } from "react";
import { ExternalLink, Loader2, Sparkles } from "lucide-react";
import { AnalyticsWindowToggle } from "./AnalyticsWindowToggle";
import { AnalyticsKpiGrid, LeadsDailyCard } from "./AnalyticsKpiGrid";
import { ConversionFunnel, deriveFunnel } from "./ConversionFunnel";
import { BySourceGrid } from "./BySourceGrid";
import { SourceTabsBar } from "./SourceTabsBar";
import { SOURCE_BY_ID, parseSourceId, type SourceId } from "./source-registry";
import { FacebookAdsView } from "./source-views/FacebookAdsView";
import { GoogleAdsView } from "./source-views/GoogleAdsView";
import { LsaView } from "./source-views/LsaView";
import { GbpView } from "./source-views/GbpView";
import { GhlView } from "./source-views/GhlView";
import { GscView } from "./source-views/GscView";
import { BingView } from "./source-views/BingView";
import { GaView } from "./source-views/GaView";
import { LlmView } from "./source-views/LlmView";
import { UnlinkedAnalyticsState } from "./UnlinkedAnalyticsState";
import { MagnetClientPicker } from "./MagnetClientPicker";
import { getProjectAnalytics, type ProjectAnalytics } from "@/actions/analytics";
import type { AnalyticsWindow } from "@/lib/magnet/types";
import type { DetailedAnalytics } from "@/lib/magnet/detailed-types";

export function ProjectAnalyticsTab({
  projectId,
  projectName,
  canManage,
}: {
  projectId: string;
  projectName: string;
  canManage: boolean;
}) {
  const [data, setData] = useState<ProjectAnalytics | null>(null);
  const [window, setWindow] = useState<AnalyticsWindow>("30d");
  const [initialLoading, setInitialLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [activeSource, setActiveSource] = useState<SourceId>("overview");

  const load = (w: AnalyticsWindow) => {
    startTransition(async () => {
      try {
        const fresh = await getProjectAnalytics(projectId, w);
        setData(fresh);
        setWindow(w);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load analytics");
      } finally {
        setInitialLoading(false);
      }
    });
  };

  useEffect(() => {
    load("30d");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (initialLoading || !data) {
    return (
      <div className="p-4 md:p-6">
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-[13px]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading analytics…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 md:p-6">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      </div>
    );
  }

  if (!data.linked) {
    return (
      <div className="p-4 md:p-6 space-y-6">
        <UnlinkedAnalyticsState
          projectId={projectId}
          projectName={projectName}
          canManage={canManage}
          reason={data.reason}
          onLinked={() => load(window)}
        />
      </div>
    );
  }

  const sourceMeta = SOURCE_BY_ID[activeSource];
  const scopeLabel = data.magnetClient.businessName;

  return (
    <div className="analytics-stage p-4 md:p-6 space-y-6">
      <div className="flex items-center gap-3">
        <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
          <Sparkles className="h-3 w-3" />
          Analytics
        </p>
        <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        {pending && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        )}
        <AnalyticsWindowToggle value={window} onChange={load} disabled={pending} />
      </div>

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-[18px] font-semibold tracking-tight">
            {data.magnetClient.businessName}
          </h2>
          <p className="text-[12px] text-muted-foreground mt-0.5">
            Linked to magnet client #{data.magnetClient.id}
            {data.magnetClient.website && (
              <>
                {" · "}
                <a
                  href={data.magnetClient.website}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  {data.magnetClient.website.replace(/^https?:\/\//, "")}
                  <ExternalLink className="h-3 w-3 opacity-60" />
                </a>
              </>
            )}
          </p>
        </div>
        {canManage && (
          <MagnetClientPicker
            projectId={projectId}
            currentMagnetClientId={data.magnetClient.id}
            currentBusinessName={data.magnetClient.businessName}
            onLinked={() => load(window)}
          />
        )}
      </div>

      <SourceTabsBar
        active={activeSource}
        onChange={(id) => setActiveSource(parseSourceId(id))}
        /* Project view doesn't currently fetch geogrid/AdviceLocal links,
           so hide the Local Presence tab here. Surface it via the main
           Analytics route → client filter where the link data is
           available on the magnet `clients` row. */
        hiddenIds={new Set(["local"])}
        /* Project view is implicitly single-client — hide tabs for
           platforms the linked client doesn't have wired up. */
        links={data.links}
      />

      {activeSource === "overview" && (
        <div className="fade-up space-y-6">
          <AnalyticsKpiGrid kpis={data.kpis} detailed={data.detailed} />
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <LeadsDailyCard kpis={data.kpis} windowLabel={data.windowLabel} />
            <ConversionFunnel
              stages={deriveFunnel(data.kpis, data.detailed)}
              windowLabel={data.windowLabel}
            />
          </div>
          <BySourceGrid
            detailed={data.detailed}
            links={data.links}
            onJumpTo={(id) => setActiveSource(id)}
          />
        </div>
      )}

      {activeSource !== "overview" && (
        <div className="source-view fade-up space-y-5">
          <ProjectSourceRenderer
            sourceId={activeSource}
            detailed={data.detailed}
            meta={sourceMeta}
            scopeLabel={scopeLabel}
          />
        </div>
      )}
    </div>
  );
}

/** Project-scoped section dispatch. Same mapping as the main analytics
 *  view's renderer but without local-presence (that's already a sibling
 *  feature of the project page). Each view owns its own SourceHeader. */
function ProjectSourceRenderer({
  sourceId,
  detailed,
  meta,
  scopeLabel,
}: {
  sourceId: SourceId;
  detailed: DetailedAnalytics;
  meta: import("./source-registry").SourceMeta;
  scopeLabel?: string;
}) {
  switch (sourceId) {
    case "fb":
      return <FacebookAdsView data={detailed.fbAds} meta={meta} scopeLabel={scopeLabel} />;
    case "google":
      return <GoogleAdsView data={detailed.googleAds} meta={meta} scopeLabel={scopeLabel} />;
    case "lsa":
      return <LsaView data={detailed.lsa} meta={meta} scopeLabel={scopeLabel} />;
    case "gbp":
      return <GbpView data={detailed.gbp} meta={meta} scopeLabel={scopeLabel} />;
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
