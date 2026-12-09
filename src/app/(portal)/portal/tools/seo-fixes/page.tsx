import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalSeoFixesPage } from "@/actions/portal-tools/seo-fixes";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { ToolPageShell } from "@/components/tool-pages/ToolPageShell";
import { SeoFixesList } from "@/components/tool-pages/seo-fixes/SeoFixesList";
import { SeoFixesClientsTab } from "@/components/tool-pages/seo-fixes/SeoFixesClientsTab";

export const dynamic = "force-dynamic";

/**
 * Known limitation (tool-pages plan, Task 8): scans read Search Console data from a source the platform
 * doesn't use yet, so new fixes and before-and-after results don't come in until that moves to the
 * platform's own analytics.
 */
const NOT_YET =
  "New fixes and before-and-after results aren't coming in yet for your clients. They start once Search Console data is moved to your reports.";

/** Fixes for the agency's clients' pages: To review, Clients and History (?tab=, ?page=). */
export default async function PortalSeoFixesPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const res = await getPortalSeoFixesPage(sp.tab, sp.page);
  if (!res.featureOn) {
    return <FeatureNotEnabled hint={me.viewer === "agency" ? "Ask your account manager to turn it on." : undefined} />;
  }
  const { tab, data, canWrite, canRunNow, host, automationOff } = res;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ToolPageShell
        title="SEO Fixes"
        tab={tab}
        counts={data.counts}
        automationOff={automationOff}
        emptyText={{ history: "No fixes done or skipped yet." }}
        emptyHint={NOT_YET}
        header={
          <p className="text-sm text-muted-foreground">
            Ready-to-paste fixes for your clients&apos; existing pages: better titles and descriptions, structured data and content refreshes.
          </p>
        }
      >
        {(tab === "review" || tab === "history") && data[tab] ? (
          <SeoFixesList tab={tab} paged={data[tab]!} canWrite={canWrite} host={host} />
        ) : null}
        {tab === "clients" && data.clients ? (
          <SeoFixesClientsTab paged={data.clients} canWrite={canWrite} canRunNow={canRunNow} host={host} />
        ) : null}
      </ToolPageShell>
    </div>
  );
}
