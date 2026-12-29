import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { addPortalLsaClients, getPortalLsaPage } from "@/actions/portal-tools/lsa";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { ToolPageShell } from "@/components/tool-pages/ToolPageShell";
import { AddClientsDialog } from "@/components/tool-pages/AddClientsDialog";
import { LsaProposalQueue } from "@/components/tool-pages/lsa/LsaProposalQueue";
import { LsaClientsTab } from "@/components/tool-pages/lsa/LsaClientsTab";
import { LsaHistory } from "@/components/tool-pages/lsa/LsaHistory";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

export const dynamic = "force-dynamic";

/** Local Services Ads for the agency's clients: To review, Clients and History (?tab=, ?page=, ?settings=). */
export default async function PortalLsaPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string; settings?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const res = await getPortalLsaPage(sp.tab, sp.page);
  if (!res.featureOn) {
    return <FeatureNotEnabled hint={me.viewer === "agency" ? "Ask your account manager to turn it on." : undefined} />;
  }
  const { tab, data, canWrite, canRunNow, host } = res;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ToolPageShell
        title="Local Services Ads"
        tab={tab}
        counts={data.counts}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Lead replies and lead ratings for your clients&apos; Local Services Ads.</p>
            <AddClientsDialog
              candidates={data.candidates}
              onAdd={addPortalLsaClients}
              disabledReason={canWrite ? undefined : TEAM_READ_ONLY}
              verb="Set up"
              done="set up"
              description="Picked clients get a starter reply. Auto-reply stays off until you switch it on."
              emptyText="Every client is already set up."
            />
          </div>
        }
      >
        {tab === "review" && data.review ? <LsaProposalQueue paged={data.review} canWrite={canWrite} /> : null}
        {tab === "clients" && data.clients ? (
          <LsaClientsTab paged={data.clients} canWrite={canWrite} canRunNow={canRunNow} host={host} openSettings={sp.settings} />
        ) : null}
        {tab === "history" && data.history ? <LsaHistory paged={data.history} /> : null}
      </ToolPageShell>
    </div>
  );
}
