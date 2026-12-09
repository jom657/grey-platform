import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalLsaAccount, listPortalLsaLeads } from "@/actions/portal-tools/lsa";
import { ClientLeadsView } from "@/components/tools/lsa/ClientLeadsView";
import { portalLsaLeadActions } from "@/components/tool-pages/lsa/portal-lead-actions";

export const dynamic = "force-dynamic";

/** One Local Services account's leads inbox. Another agency's id (or a tool that's off) is a 404. */
export default async function PortalLsaLeadsPage({ params }: { params: Promise<{ lsaCustomerId: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { lsaCustomerId } = await params;
  const account = await getPortalLsaAccount(lsaCustomerId);
  if (!account) notFound();
  const leads = await listPortalLsaLeads(account.lsaCustomerId);

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <ClientLeadsView
        lsaCustomerId={account.lsaCustomerId}
        businessName={account.businessName}
        leads={leads}
        actions={portalLsaLeadActions(account.lsaCustomerId)}
        basePath="/portal/tools/lsa"
        markReadOnOpen={me.canWrite}
      />
    </div>
  );
}
