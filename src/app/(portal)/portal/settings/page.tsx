import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { loadTeamAgency } from "@/lib/agencies/team-portal";
import { AgencyHeader, AgencySettings } from "@/components/admin/agencies/AgencyDetail";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";

// Team only (an active ADMIN or MANAGER working in this agency's portal): brand, features,
// reply-to and intake, with the team's own actions. Agency staff and a team MEMBER get a 404.
export default async function PortalSettingsPage() {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (me.viewer !== "team" || !me.canWrite) notFound();
  const data = await loadTeamAgency(me.agencyId);
  if (!data) notFound();
  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-8 sm:px-6">
      <AgencyHeader agency={data.agency} reportingLogins={data.reportingLogins} />
      <AgencySettings agency={data.agency} />
      <AgencyIntakeSection agencyId={me.agencyId} />
    </div>
  );
}
