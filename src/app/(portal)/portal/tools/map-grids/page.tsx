import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalMapGridsPage } from "@/actions/portal-tools/map-grids";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { ToolPageShell } from "@/components/tool-pages/ToolPageShell";
import { MapGridsClientsTab } from "@/components/tool-pages/map-grids/MapGridsClientsTab";
import { MapGridsHistory } from "@/components/tool-pages/map-grids/MapGridsHistory";

export const dynamic = "force-dynamic";

/** Map grids for the agency's clients: Clients and History (?tab=, ?page=). No To review tab. */
export default async function PortalMapGridsPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const res = await getPortalMapGridsPage(sp.tab, sp.page);
  if (!res.featureOn) {
    return <FeatureNotEnabled hint={me.viewer === "agency" ? "Ask your account manager to turn it on." : undefined} />;
  }
  const { tab, data, canWrite, canRunNow } = res;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ToolPageShell
        title="Map grids"
        tab={tab}
        counts={data.counts}
        emptyText={{ history: "No scans yet." }}
        header={
          <p className="text-sm text-muted-foreground">
            Where each client shows in Google Maps across a grid of points around the business.
          </p>
        }
      >
        {tab === "clients" && data.clients ? (
          <MapGridsClientsTab paged={data.clients} canWrite={canWrite} canRunNow={canRunNow} />
        ) : null}
        {tab === "history" && data.history ? <MapGridsHistory paged={data.history} /> : null}
      </ToolPageShell>
    </div>
  );
}
