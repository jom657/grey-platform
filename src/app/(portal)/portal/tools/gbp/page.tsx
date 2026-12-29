import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { addPortalGbpClients, getPortalGbpPage } from "@/actions/portal-tools/gbp";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { ToolPageShell } from "@/components/tool-pages/ToolPageShell";
import { AddClientsDialog } from "@/components/tool-pages/AddClientsDialog";
import { GbpReviewQueue } from "@/components/tool-pages/gbp/GbpReviewQueue";
import { GbpClientsTab } from "@/components/tool-pages/gbp/GbpClientsTab";
import { GbpHistory } from "@/components/tool-pages/gbp/GbpHistory";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

export const dynamic = "force-dynamic";

/** Business Profile for the agency's clients: To review, Clients and History (?tab=, ?page=). */
export default async function PortalGbpPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const res = await getPortalGbpPage(sp.tab, sp.page);
  if (!res.featureOn) {
    return <FeatureNotEnabled hint={me.viewer === "agency" ? "Ask your account manager to turn it on." : undefined} />;
  }
  const { tab, data, canWrite, canRunNow, host } = res;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ToolPageShell
        title="Business Profile"
        tab={tab}
        counts={data.counts}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Google reviews and posts for your clients&apos; Business Profiles.</p>
            <AddClientsDialog
              candidates={data.candidates}
              onAdd={addPortalGbpClients}
              disabledReason={canWrite ? undefined : TEAM_READ_ONLY}
              description="Pick the clients to turn Business Profile on for. A client used for the first time starts with replies by hand and no automatic posts, until you change its settings."
            />
          </div>
        }
      >
        {tab === "review" && data.review ? <GbpReviewQueue paged={data.review} canWrite={canWrite} host={host} /> : null}
        {tab === "clients" && data.clients ? <GbpClientsTab paged={data.clients} canWrite={canWrite} canRunNow={canRunNow} host={host} /> : null}
        {tab === "history" && data.history ? <GbpHistory paged={data.history} /> : null}
      </ToolPageShell>
    </div>
  );
}
