import { notFound } from "next/navigation";
import { getAgencyDetail } from "@/actions/agencies";
import { AgencyDetailView } from "@/components/admin/agencies/AgencyDetail";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { safeClientEmailState } from "@/lib/agencies/client-email-notice";
import { auth } from "@/lib/auth";

export default async function AgencyPage({
  params,
}: {
  params: Promise<{ agencyId: string }>;
}) {
  const { agencyId } = await params;
  const agency = await getAgencyDetail(agencyId);
  if (!agency) notFound();
  // Client email in the agency's name (E2): loading this page also starts the
  // 7-day notice the first time the agency has a sender and a reply-to email.
  const clientEmail = await safeClientEmailState(agencyId);
  // Display only: startAgencyPreview re-checks ADMIN against the database.
  const canPreview = (await auth())?.user?.role === "ADMIN";
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <ClientEmailNotice state={clientEmail} showNotReady className="mb-6" />
      <AgencyDetailView agency={agency} canPreview={canPreview} />
      <AgencyIntakeSection agencyId={agencyId} />
    </div>
  );
}
