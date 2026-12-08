import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { loadTeamAgency } from "@/lib/agencies/team-portal";
import { AgencyAccounts, AgencyHeader } from "@/components/admin/agencies/AgencyDetail";

// Team only (an active ADMIN or MANAGER working in this agency's portal): the agency's logins,
// its reporting login and sign-in links, with the team's own actions (they check the team role).
// Agency staff and a team MEMBER get a 404, as if the page didn't exist.
export default async function PortalAccountsPage() {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (me.viewer !== "team" || !me.canWrite) notFound();
  const data = await loadTeamAgency(me.agencyId);
  if (!data) notFound();
  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-8 sm:px-6">
      <AgencyHeader agency={data.agency} reportingLogins={data.reportingLogins} />
      <AgencyAccounts agency={data.agency} reportingLogins={data.reportingLogins} canConnectReporting={me.canWrite} />
    </div>
  );
}
