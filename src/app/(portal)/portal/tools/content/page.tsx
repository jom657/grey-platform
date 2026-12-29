import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { enrolPortalContentClients, getPortalContentPage } from "@/actions/portal-tools/content";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { ToolPageShell } from "@/components/tool-pages/ToolPageShell";
import { AddClientsDialog } from "@/components/tool-pages/AddClientsDialog";
import { ContentReviewQueue } from "@/components/tool-pages/content/ContentReviewQueue";
import { ContentClientsTab } from "@/components/tool-pages/content/ContentClientsTab";
import { ContentHistory } from "@/components/tool-pages/content/ContentHistory";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

export const dynamic = "force-dynamic";

/** Put clients on Blog & Social (the team's Turn on clients; the action refuses agency users). */
async function addClients(ids: string[]) {
  "use server";
  return enrolPortalContentClients(ids, true);
}

/** Blog posts for the agency's clients: To review, Clients and History (?tab=, ?page=, ?settings=). */
export default async function PortalContentPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string; settings?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const res = await getPortalContentPage(sp.tab, sp.page);
  if (!res.featureOn) {
    return <FeatureNotEnabled hint={me.viewer === "agency" ? "Ask your account manager to turn it on." : undefined} />;
  }
  const { tab, data, canWrite, canRunNow, canEnrol, host, automationOff } = res;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ToolPageShell
        title="Content"
        tab={tab}
        counts={data.counts}
        automationOff={automationOff}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Blog posts for your clients&apos; websites: review drafts, choose ideas and see what went live.</p>
            {me.viewer === "agency" ? (
              <p className="text-sm text-muted-foreground">Ask your account manager to turn on more clients.</p>
            ) : (
              <AddClientsDialog
                candidates={data.candidates}
                onAdd={addClients}
                description="Picked clients get blog posts written on their schedule. Finish each client's setup afterwards."
                disabledReason={!canWrite ? TEAM_READ_ONLY : !canEnrol ? "Automatic runs are off for this agency." : undefined}
              />
            )}
          </div>
        }
      >
        {tab === "review" && data.review ? <ContentReviewQueue paged={data.review} canWrite={canWrite} host={host} /> : null}
        {tab === "clients" && data.clients ? (
          <ContentClientsTab paged={data.clients} canWrite={canWrite} canRunNow={canRunNow} host={host} openSettings={sp.settings} notOn={data.candidates.length} />
        ) : null}
        {tab === "history" && data.history ? <ContentHistory paged={data.history} /> : null}
      </ToolPageShell>
    </div>
  );
}
