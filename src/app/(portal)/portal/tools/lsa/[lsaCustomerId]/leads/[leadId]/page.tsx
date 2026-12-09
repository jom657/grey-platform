import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalLsaAccount, getPortalLsaLead } from "@/actions/portal-tools/lsa";
import { LeadDetailView } from "@/components/tools/lsa/LeadDetailView";
import { portalLsaLeadActions } from "@/components/tool-pages/lsa/portal-lead-actions";

export const dynamic = "force-dynamic";

/** One lead: details, rating and the conversation. A lead outside the agency's account is a 404. */
export default async function PortalLsaLeadPage({ params }: { params: Promise<{ lsaCustomerId: string; leadId: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { lsaCustomerId, leadId } = await params;
  const account = await getPortalLsaAccount(lsaCustomerId);
  if (!account) notFound();
  const detail = await getPortalLsaLead(account.lsaCustomerId, leadId);
  if (!detail) notFound();

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-12 sm:px-6">
      <LeadDetailView
        lsaCustomerId={account.lsaCustomerId}
        businessName={account.businessName}
        detail={detail}
        actions={portalLsaLeadActions(account.lsaCustomerId)}
        basePath="/portal/tools/lsa"
        readOnly={!me.canWrite}
      />
    </div>
  );
}
