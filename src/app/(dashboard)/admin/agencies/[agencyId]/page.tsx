import { notFound } from "next/navigation";
import { getAgencyDetail } from "@/actions/agencies";
import { AgencyDetailView } from "@/components/admin/agencies/AgencyDetail";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";

export default async function AgencyPage({
  params,
}: {
  params: Promise<{ agencyId: string }>;
}) {
  const { agencyId } = await params;
  const agency = await getAgencyDetail(agencyId);
  if (!agency) notFound();
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <AgencyDetailView agency={agency} />
      <AgencyIntakeSection agencyId={agencyId} />
    </div>
  );
}
