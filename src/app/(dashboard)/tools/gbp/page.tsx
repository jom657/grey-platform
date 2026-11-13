import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { Star } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getGbpConfigured, listGbpClientRows, getGbpOverviewSummary } from "@/actions/gbp";
import { GbpAutomationView } from "@/components/tools/gbp/GbpManagerView";

export const dynamic = "force-dynamic";

export default async function GbpAutomationPage() {
  await requireAdminOrManager();
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:gbp"))) return <FeatureNotEnabled />;
  const configured = await getGbpConfigured();
  const [rows, summary] = configured
    ? await Promise.all([listGbpClientRows(), getGbpOverviewSummary()])
    : [[], { totalLocations: 0, linkedLocations: 0, activeLocations: 0, cancelledLocations: 0, unlinkedLocations: 0, cancelledClients: 0 }];

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <Star className="h-3.5 w-3.5" />
            Tools · Business Profile
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">
            GBP Automation
          </h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Monitor each client&apos;s Google reviews and reply with on-brand AI drafts.
            Turn it on per client, then tune the reply mode, voice, and alerts.
          </p>
        </div>
      </header>

      {configured ? (
        <GbpAutomationView rows={rows} summary={summary} />
      ) : (
        <div className="rounded-2xl border border-dashed border-border/60 px-6 py-10 text-center">
          <p className="text-[14px] font-medium">Google Business Profile isn&apos;t configured</p>
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">
            Set <code>GOOGLE_GBP_CLIENT_ID</code>, <code>GOOGLE_GBP_CLIENT_SECRET</code> and{" "}
            <code>GOOGLE_GBP_REFRESH_TOKEN</code> (a <code>business.manage</code> token for the agency
            account), then reload.
          </p>
        </div>
      )}
    </div>
  );
}
