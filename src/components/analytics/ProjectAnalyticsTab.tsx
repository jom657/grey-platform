"use client";

import { useEffect, useState, useTransition } from "react";
import { ExternalLink, Loader2, Sparkles } from "lucide-react";
import { AnalyticsWindowToggle } from "./AnalyticsWindowToggle";
import { AnalyticsKpiGrid } from "./AnalyticsKpiGrid";
import { DetailedAnalyticsSections } from "./DetailedSections";
import { UnlinkedAnalyticsState } from "./UnlinkedAnalyticsState";
import { MagnetClientPicker } from "./MagnetClientPicker";
import { getProjectAnalytics, type ProjectAnalytics } from "@/actions/analytics";
import type { AnalyticsWindow } from "@/lib/magnet/types";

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

  return (
    <div className="p-4 md:p-6 space-y-6">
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

      <AnalyticsKpiGrid kpis={data.kpis} windowLabel={data.windowLabel} />

      <section className="pt-2 space-y-4">
        <div className="flex items-center gap-3">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
            <Sparkles className="h-3 w-3" />
            Detailed report
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        </div>
        <DetailedAnalyticsSections
          detailed={data.detailed}
          windowLabel={data.windowLabel}
          idPrefix={`p-${projectId}-`}
        />
      </section>
    </div>
  );
}
